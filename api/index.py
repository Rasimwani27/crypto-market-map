"""Vercel serverless entry point.

Vercel serves static/ as the website and runs this function for /api/snapshot and /api/node.
It downloads fresh data at most every few minutes per warm instance, and the CDN caches each
response (s-maxage) so most visitors never wait for a download.
"""
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import parse_qs, urlparse

os.environ.setdefault("MARKET_MAP_DATA", "/tmp/market-map")  # the only writable place on Vercel
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server as S  # noqa: E402

FRESH_SECONDS = 240
_lock = threading.Lock()
_last = 0.0


def ensure_fresh() -> None:
    global _last
    with _lock:
        if S.STATE.get("snapshot") is None or time.time() - _last > FRESH_SECONDS:
            S.refresh_once()
            _last = time.time()


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        query = parse_qs(urlparse(self.path).query)
        try:
            ensure_fresh()
            if "id" in query:
                body = S.node_detail(query["id"][0])
                cache = "public, max-age=0, s-maxage=300, stale-while-revalidate=3600"
            else:
                body = {"status": "ok", "refreshing": False, "snapshot": S.STATE["snapshot"]}
                cache = "public, max-age=0, s-maxage=300, stale-while-revalidate=86400"
            data, code = json.dumps(body, default=lambda o: None).encode("utf-8"), 200
        except Exception as exc:  # report, don't cache
            data, code, cache = json.dumps({"status": "error", "error": str(exc), "snapshot": None}).encode("utf-8"), 500, "no-store"
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", cache)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
