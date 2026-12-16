#!/usr/bin/env python3
"""Crypto Market Map: a local dashboard of how crypto is linked to itself, to stocks and to macro.

    python tools/market_map/server.py [--port 43210]      then open http://127.0.0.1:43210

Data (all free, no keys): Bybit daily candles for coins plus funding and open interest, Yahoo Finance
daily closes for stocks, the dollar, yields, gold and oil, CoinGecko for market caps and BTC
dominance, and RSS news (Cointelegraph, Decrypt, The Block, CoinDesk, CNBC, the Federal Reserve).
Refreshed every 5 minutes in the background; the last good data is kept in ./data/ so the
page opens instantly after a restart.
"""
from __future__ import annotations

import argparse
import html
import json
import os
import math
import re
import sys
import threading
import time
import traceback
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
import pandas as pd

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import universe as U  # noqa: E402

DATA_DIR = Path(os.environ.get("MARKET_MAP_DATA", HERE / "data"))
STATIC = HERE / "static"
UA = {"User-Agent": "Mozilla/5.0 (compatible; crypto-market-map/1.0)"}
REFRESH_SECONDS = 5 * 60
HISTORY_DAYS = 730
WINDOWS = (30, 90, 180)

STATE: dict = {"status": "starting", "updated": None, "errors": [], "snapshot": None}
LOCK = threading.Lock()
PRICES: dict[str, pd.Series] = {}


# ----------------------------------------------------------------------------- fetching
def _get(url: str, timeout: float = 25.0, raw: bool = False, attempts: int = 3):
    last = None
    for attempt in range(attempts):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
                body = r.read()
            return body if raw else json.loads(body)
        except Exception as exc:  # network blip or rate limit: back off and retry
            last = exc
            if attempt + 1 < attempts:
                time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"{url.split('?')[0]}: {last}")


def fetch_bybit_daily(symbols) -> tuple[pd.Series, str]:
    """Daily closes (UTC date index) from Bybit spot, falling back to the linear perp."""
    errors = []
    for sym, factor in symbols:
        for cat in ("spot", "linear"):
            try:
                d = _get(f"https://api.bybit.com/v5/market/kline?category={cat}&symbol={sym}&interval=D&limit=1000")
                rows = (d.get("result") or {}).get("list") or []
                if d.get("retCode") != 0 or len(rows) < 30:
                    continue
                idx = pd.to_datetime([int(r[0]) for r in rows], unit="ms", utc=True).normalize()
                s = pd.Series([float(r[4]) * factor for r in rows], index=idx).sort_index()
                return s[~s.index.duplicated()], f"{sym} ({cat})"
            except Exception as exc:
                errors.append(str(exc))
    raise RuntimeError(f"no Bybit data for {[s for s, _ in symbols]} {errors[-1] if errors else ''}")


def fetch_yahoo_daily(symbol: str) -> pd.Series:
    q = urllib.parse.quote(symbol)
    d = _get(f"https://query1.finance.yahoo.com/v8/finance/chart/{q}?range=3y&interval=1d")
    r = d["chart"]["result"][0]
    closes = r["indicators"]["quote"][0]["close"]
    idx = pd.to_datetime(r["timestamp"], unit="s", utc=True).normalize()
    s = pd.Series(closes, index=idx, dtype="float64").dropna().sort_index()
    return s[~s.index.duplicated(keep="last")]


def fetch_derivatives() -> dict:
    d = _get("https://api.bybit.com/v5/market/tickers?category=linear")
    out = {}
    for t in (d.get("result") or {}).get("list") or []:
        out[t["symbol"]] = {"funding": float(t.get("fundingRate") or 0) * 100,
                            "oi_usd": float(t.get("openInterestValue") or 0),
                            "vol24_usd": float(t.get("turnover24h") or 0)}
    return out


def fetch_coingecko() -> tuple[dict, dict]:
    ids = ",".join(v[4] for v in U.CRYPTO.values())
    caps = {}
    try:
        rows = _get(f"https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids={ids}&per_page=250")
        by_id = {r["id"]: r for r in rows}
        for k, v in U.CRYPTO.items():
            r = by_id.get(v[4])
            if r:
                caps[k] = {"mcap": r.get("market_cap"), "rank": r.get("market_cap_rank"), "image": r.get("image")}
    except Exception:
        pass
    glob = {}
    try:
        g = _get("https://api.coingecko.com/api/v3/global")["data"]
        glob = {"total_mcap": g["total_market_cap"]["usd"], "mcap_change_24h": g.get("market_cap_change_percentage_24h_usd"),
                "btc_dom": g["market_cap_percentage"].get("btc"), "eth_dom": g["market_cap_percentage"].get("eth"),
                "stable_dom": sum(g["market_cap_percentage"].get(x, 0) for x in ("usdt", "usdc"))}
    except Exception:
        pass
    return caps, glob


# ----------------------------------------------------------------------------- news
def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", text or ""))).strip()


def _has(text: str, word: str) -> bool:
    return re.search(r"(?<![a-z0-9])" + re.escape(word) + r"(?![a-z0-9])", text) is not None


def _feed(url: str):
    return ET.fromstring(_get(url, raw=True, timeout=15, attempts=2))


def fetch_news() -> tuple[list[dict], list[str]]:
    items, errors = [], []
    with ThreadPoolExecutor(max_workers=len(U.RSS_FEEDS)) as pool:
        roots = {f: pool.submit(_feed, f[2]) for f in U.RSS_FEEDS}
    for (source, kind, url), fut in roots.items():
        try:
            root = fut.result()
        except Exception as exc:
            errors.append(f"news {source}: {exc}")
            continue
        for it in root.iter("item"):
            title = _clean(it.findtext("title"))
            if not title:
                continue
            desc = _clean(it.findtext("description"))[:400]
            try:
                when = parsedate_to_datetime(it.findtext("pubDate")).astimezone(timezone.utc)
            except Exception:
                when = datetime.now(timezone.utc)
            text = f"{title} {desc}".lower()
            head = title.lower()
            nodes = [k for k, words in U.NEWS_KEYWORDS.items() if any(_has(text, w) for w in words)]
            topics = [k for k, words in U.NEWS_TOPICS.items() if any(_has(text, w) for w in words)]
            pos = sum(_has(head, w) for w in U.POSITIVE) + 0.5 * sum(_has(text, w) for w in U.POSITIVE)
            neg = sum(_has(head, w) for w in U.NEGATIVE) + 0.5 * sum(_has(text, w) for w in U.NEGATIVE)
            score = 0.0 if pos + neg == 0 else round((pos - neg) / (pos + neg), 2)
            items.append({"title": title, "summary": desc, "link": (it.findtext("link") or "").strip(), "source": source,
                          "kind": kind, "time": when.isoformat(), "nodes": nodes, "topics": topics, "score": score})
    seen, out = set(), []
    for it in sorted(items, key=lambda x: x["time"], reverse=True):
        key = it["title"].lower()[:80]
        if key not in seen:
            seen.add(key)
            out.append(it)
    return out[:400], errors


# ----------------------------------------------------------------------------- analytics
def _returns(a: pd.Series, b: pd.Series, days: int, lag: int = 0) -> tuple[np.ndarray, np.ndarray] | None:
    """Log returns of a and b over the last `days` calendar days, on the dates both traded.

    Only closed days are used (today's candle is still forming). lag=1 pairs a's return on day t with
    b's return on the next shared day (does a lead b?).
    """
    today = pd.Timestamp.now(tz="UTC").normalize()
    df = pd.concat([a, b], axis=1, join="inner").dropna()
    df = df[df.index < today]
    r = np.log(df).diff().dropna()
    r = r[r.index >= today - pd.Timedelta(days=days)]
    if lag:
        x, y = r.iloc[:-lag, 0].to_numpy(), r.iloc[lag:, 1].to_numpy()
    else:
        x, y = r.iloc[:, 0].to_numpy(), r.iloc[:, 1].to_numpy()
    if len(x) < max(10, days // 7):
        return None
    return x, y


def corr_matrices(prices: dict, ids: list) -> dict:
    """Every pairwise correlation, computed exactly like corr() (dates both traded, closed days only,
    log returns, window and minimum-length rules) but with plain numpy so it takes well under a second."""
    today = pd.Timestamp.now(tz="UTC").normalize()
    px = pd.DataFrame({k: prices[k] for k in ids}).sort_index()
    px = px[px.index < today]
    dates = px.index.values
    logs = np.log(px.to_numpy(dtype="float64"))
    have = ~np.isnan(logs)
    starts = {w: (today - pd.Timedelta(days=w)).to_datetime64() for w in WINDOWS}
    out = {str(w): [[1.0 if i == j else None for j in range(len(ids))] for i in range(len(ids))] for w in WINDOWS}
    for i in range(len(ids)):
        for j in range(i + 1, len(ids)):
            rows = np.flatnonzero(have[:, i] & have[:, j])
            if len(rows) < 3:
                continue
            ra, rb, rd = np.diff(logs[rows, i]), np.diff(logs[rows, j]), dates[rows][1:]
            for w in WINDOWS:
                m = rd >= starts[w]
                x, y = ra[m], rb[m]
                if len(x) < max(10, w // 7) or x.std() == 0 or y.std() == 0:
                    continue
                c = round(float(np.corrcoef(x, y)[0, 1]), 3)
                out[str(w)][i][j] = out[str(w)][j][i] = c
    return out


def corr(a, b, days, lag=0):
    xy = _returns(a, b, days, lag)
    if xy is None or np.std(xy[0]) == 0 or np.std(xy[1]) == 0:
        return None
    return float(np.corrcoef(*xy)[0, 1])


def beta(a, b, days):
    xy = _returns(a, b, days)
    if xy is None or np.var(xy[1]) == 0:
        return None
    return float(np.cov(xy[0], xy[1])[0, 1] / np.var(xy[1], ddof=1))


def pct(s: pd.Series, days: int):
    if len(s) < 2:
        return None
    end = s.index[-1]
    past = s[s.index <= end - pd.Timedelta(days=days)]
    if not len(past):
        return None
    return float((s.iloc[-1] / past.iloc[-1] - 1) * 100)


def vol(s: pd.Series, days=30, crypto=True):
    r = np.log(s).diff().dropna()
    r = r[r.index >= s.index[-1] - pd.Timedelta(days=days)]
    if len(r) < 5:
        return None
    return float(r.std() * math.sqrt(365 if crypto else 252) * 100)


def describe_corr(c):
    if c is None:
        return "not enough data"
    a = abs(c)
    word = "very strongly" if a >= 0.75 else "strongly" if a >= 0.5 else "somewhat" if a >= 0.3 else "barely"
    if a < 0.15:
        return "moves independently"
    return f"{word} moves {'with' if c > 0 else 'against'}"


def build_snapshot(prices, sources, derivs, caps, glob, news, errors) -> dict:
    nodes = []
    meta = {}
    for k, v in U.CRYPTO.items():
        meta[k] = {"name": v[0], "group": v[1], "desc": v[2], "kind": "crypto"}
    for k, v in U.MARKETS.items():
        meta[k] = {"name": v[0], "group": v[1], "desc": v[2], "kind": "market"}
    ids = [k for k in meta if k in prices]
    btc = prices.get("BTC")
    now = datetime.now(timezone.utc)
    news_count = {k: 0 for k in ids}
    news_score = {k: [] for k in ids}
    for it in news:
        age_h = (now - datetime.fromisoformat(it["time"])).total_seconds() / 3600
        if age_h <= 72:
            for n in it["nodes"]:
                if n in news_count:
                    news_count[n] += 1
                    news_score[n].append(it["score"])
    for k in ids:
        s = prices[k]
        m = meta[k]
        crypto = m["kind"] == "crypto"
        sym = (U.CRYPTO[k][3][0][0] if crypto else None)
        d = derivs.get(sym) if sym else None
        if crypto and d is None:
            for alt, _ in U.CRYPTO[k][3]:
                d = derivs.get(alt) or d
        nodes.append({
            "id": k, **m, "price": float(s.iloc[-1]), "last_date": s.index[-1].date().isoformat(),
            "chg1d": pct(s, 1), "chg7d": pct(s, 7), "chg30d": pct(s, 30), "chg90d": pct(s, 90),
            "vol30": vol(s, 30, crypto),
            "beta_btc": beta(s, btc, 90) if btc is not None and k != "BTC" else (1.0 if k == "BTC" else None),
            "corr_btc": {str(w): (corr(s, btc, w) if btc is not None and k != "BTC" else None) for w in WINDOWS},
            "lead_btc": corr(s, btc, 180, lag=1) if btc is not None and k != "BTC" else None,
            "source": sources.get(k), "mcap": (caps.get(k) or {}).get("mcap"), "rank": (caps.get(k) or {}).get("rank"),
            "image": (caps.get(k) or {}).get("image"), "spark": [round(float(v), 10) for v in s.iloc[-31:]],
            "funding": d["funding"] if d else None, "oi_usd": d["oi_usd"] if d else None,
            "news72h": news_count.get(k, 0),
            "news_mood": round(float(np.mean(news_score[k])), 2) if news_score.get(k) else None,
        })
    matrix = corr_matrices(prices, ids)
    links = [{"source": a, "target": b, "kind": kind, "why": why} for a, b, kind, why in U.LINKS if a in prices and b in prices]
    # Plain-language read of what BTC is tracking now (30 and 90 days).
    tracking = []
    if btc is not None:
        for k in ("NDX", "SPX", "NVDA", "DXY", "US10Y", "GOLD", "OIL", "VIX", "USDJPY", "MSTR", "IBIT"):
            if k in prices:
                c30, c90 = corr(prices[k], btc, 30), corr(prices[k], btc, 90)
                tracking.append({"id": k, "name": meta[k]["name"], "c30": c30, "c90": c90,
                                 "text": f"BTC {describe_corr(c30)} {meta[k]['name']} (30 days)"})
        tracking.sort(key=lambda t: -abs(t["c30"] or 0))
    topics = {}
    for it in news:
        if (now - datetime.fromisoformat(it["time"])).total_seconds() <= 72 * 3600:
            for t in it["topics"]:
                topics.setdefault(t, {"count": 0, "score": 0.0})
                topics[t]["count"] += 1
                topics[t]["score"] += it["score"]
    topics = [{"topic": t, "count": v["count"], "mood": round(v["score"] / v["count"], 2)} for t, v in topics.items()]
    topics.sort(key=lambda t: -t["count"])
    return {
        "updated": now.isoformat(), "groups": U.GROUPS, "nodes": nodes, "ids": ids, "matrix": matrix, "links": links,
        "tracking": tracking, "global": glob, "news": news, "topics": topics, "errors": errors[-30:],
        "windows": list(WINDOWS),
    }


# ----------------------------------------------------------------------------- refresh loop
def _fetch_one(job):
    kind, k, v = job
    if kind == "crypto":
        s, src = fetch_bybit_daily(v[3])
        return k, s, f"Bybit {src}"
    return k, fetch_yahoo_daily(v[3]), f"Yahoo {v[3]}"


def refresh_once() -> None:
    errors: list[str] = []
    prices: dict[str, pd.Series] = {}
    sources: dict[str, str] = {}
    jobs = [("crypto", k, v) for k, v in U.CRYPTO.items()] + [("market", k, v) for k, v in U.MARKETS.items()]
    with ThreadPoolExecutor(max_workers=8) as pool:
        futures = {pool.submit(_fetch_one, j): j for j in jobs}
        side = {"derivs": pool.submit(fetch_derivatives), "cg": pool.submit(fetch_coingecko), "news": pool.submit(fetch_news)}
        for f in as_completed(futures):
            k = futures[f][1]
            try:
                k, s, src = f.result()
                prices[k], sources[k] = s, src
            except Exception as exc:
                errors.append(f"{k}: {exc}")
        try:
            derivs = side["derivs"].result()
        except Exception as exc:
            derivs = {}
            errors.append(f"funding/OI: {exc}")
        caps, glob = side["cg"].result()
        news, news_errors = side["news"].result()
    if not caps:
        errors.append("CoinGecko market caps unavailable (rate limit?)")
    errors += news_errors
    cutoff = pd.Timestamp.now(tz="UTC") - pd.Timedelta(days=HISTORY_DAYS)
    prices = {k: s[s.index >= cutoff] for k, s in prices.items() if len(s) > 10}
    snap = build_snapshot(prices, sources, derivs, caps, glob, news, errors)
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    (DATA_DIR / "snapshot.json").write_text(json.dumps(snap), encoding="utf-8")
    pd.DataFrame(prices).to_csv(DATA_DIR / "prices.csv")
    with LOCK:
        PRICES.clear()
        PRICES.update(prices)
        STATE.update(status="ok", updated=snap["updated"], errors=errors, snapshot=snap)
    print(f"[{datetime.now():%H:%M:%S}] refreshed: {len(prices)} series, {len(news)} news, {len(errors)} warnings", flush=True)


def load_cached() -> None:
    try:
        snap = json.loads((DATA_DIR / "snapshot.json").read_text(encoding="utf-8"))
        df = pd.read_csv(DATA_DIR / "prices.csv", index_col=0, parse_dates=True)
        if df.index.tz is None:
            df.index = df.index.tz_localize("UTC")
        with LOCK:
            PRICES.update({c: df[c].dropna() for c in df.columns})
            STATE.update(status="cached", updated=snap["updated"], snapshot=snap)
        print(f"Loaded cached data from {snap['updated']}", flush=True)
    except Exception:
        pass


def refresh_loop() -> None:
    while True:
        with LOCK:
            STATE["refreshing"] = True
        try:
            refresh_once()
        except Exception as exc:
            traceback.print_exc()
            with LOCK:
                STATE["errors"] = [f"refresh failed: {exc}"]
                if STATE["snapshot"] is None:
                    STATE["status"] = "error"
        finally:
            with LOCK:
                STATE["refreshing"] = False
        for _ in range(REFRESH_SECONDS):
            time.sleep(1)
            if STATE.get("refresh_now"):
                STATE["refresh_now"] = False
                break


# ----------------------------------------------------------------------------- detail for one node
def node_detail(node_id: str) -> dict:
    with LOCK:
        s = PRICES.get(node_id)
        btc = PRICES.get("BTC")
        others = dict(PRICES)
    if s is None:
        return {"error": f"unknown {node_id}"}
    hist = s[s.index >= s.index[-1] - pd.Timedelta(days=365)]
    out = {"id": node_id, "prices": [[d.date().isoformat(), round(float(v), 8)] for d, v in hist.items()]}
    if btc is not None and node_id != "BTC":
        df = pd.concat([s, btc], axis=1, join="inner").dropna()
        r = np.log(df).diff().dropna()
        roll = r.iloc[:, 0].rolling(30).corr(r.iloc[:, 1]).dropna()
        roll = roll[roll.index >= roll.index[-1] - pd.Timedelta(days=365)] if len(roll) else roll
        out["roll_corr_btc"] = [[d.date().isoformat(), round(float(v), 3)] for d, v in roll.items()]
    peers = []
    for k, o in others.items():
        if k == node_id:
            continue
        c90 = corr(s, o, 90)
        if c90 is not None:
            peers.append({"id": k, "c30": corr(s, o, 30), "c90": c90, "c180": corr(s, o, 180), "lead": corr(o, s, 180, lag=1)})
    peers.sort(key=lambda p: -p["c90"])
    out["peers"] = peers
    return out


# ----------------------------------------------------------------------------- http
class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # quiet
        pass

    def _send(self, code: int, body: bytes, ctype: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _json(self, data, code=200):
        self._send(code, json.dumps(data, default=lambda o: None).encode("utf-8"), "application/json; charset=utf-8")

    def do_GET(self):
        url = urllib.parse.urlparse(self.path)
        if url.path == "/api/snapshot":
            with LOCK:
                snap, status, refreshing = STATE["snapshot"], STATE["status"], STATE.get("refreshing", False)
            return self._json({"status": status, "refreshing": refreshing, "snapshot": snap})
        if url.path == "/api/node":
            nid = urllib.parse.parse_qs(url.query).get("id", [""])[0]
            return self._json(node_detail(nid))
        path = "index.html" if url.path in ("/", "") else url.path.lstrip("/")
        f = (STATIC / path).resolve()
        if STATIC.resolve() not in f.parents or not f.is_file():
            return self._send(404, b"not found", "text/plain")
        ctype = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
                 ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml"}.get(f.suffix, "application/octet-stream")
        return self._send(200, f.read_bytes(), ctype)

    def do_POST(self):
        if self.path == "/api/refresh":
            STATE["refresh_now"] = True
            return self._json({"ok": True})
        return self._send(404, b"not found", "text/plain")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=43210)
    ap.add_argument("--once", action="store_true", help="refresh the data once and exit (for testing)")
    args = ap.parse_args()
    if args.once:
        refresh_once()
        return
    load_cached()
    threading.Thread(target=refresh_loop, daemon=True).start()
    srv = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"Crypto Market Map on http://127.0.0.1:{args.port}", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
