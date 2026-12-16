# Crypto Market Map

**What is moving crypto today, explained in plain English.**

A live, local dashboard that shows how crypto is connected: to Bitcoin, to each other, and to the outside world (US stocks, the dollar, interest rates, gold, oil, fear). Think of the "who supplies whom" maps banks use for sectors, rebuilt around crypto and written so anyone can read it.

### 🔴 Live: **https://crypto-market-map-seven.vercel.app**

![Hero](docs/hero.png)

## What you get

| Section | What it answers |
|---|---|
| **Headline + mood** | Is today good or bad for crypto, and *why*: is it the outside world, or something inside crypto? |
| **01 What's pushing crypto?** | A tug-of-war: which markets are pulling crypto up or down right now, and how strongly each one is linked to Bitcoin. |
| **02 The whole market in one picture** | A heatmap of every coin: size = market cap, colour = today's move. |
| **03 Check my coin** | Pick a coin and get straight answers: does it follow Bitcoin, how hard it swings, what it depends on, what depends on it, what futures traders are doing, latest news. |
| **04 If Bitcoin moves 10%…** | How far each coin usually moves, and whether that number is reliable. |
| **05 Same bet?** | Which coins are really just Bitcoin in disguise (holding five of them is not diversifying). |
| **06 Families** | Ethereum, Solana, Bitcoin and gold, with everything built on, backed by or holding them. |
| **07 News** | Latest crypto and macro headlines, tagged by coin, with a rough mood. |
| **3D galaxy** | An optional interactive 3D map with five "lenses" (ecosystems, world forces, follow the leader, movers, news heat). |

![Forces](docs/forces.png)
![Market](docs/market.png)
![Same bet](docs/samebet.png)
![Families](docs/families.png)

## Run it

Needs Python 3.10+.

```bash
pip install -r requirements.txt
python server.py
```

Then open **http://127.0.0.1:43210**. On Windows you can just double-click `start.bat`; on macOS or Linux, run `./start.sh`.

The first start downloads about two years of daily prices (about a minute). After that, data refreshes every 5 minutes in the background, and the last good copy is cached in `./data/` so the page opens instantly next time.

## Deploy your own (Vercel)

The repo deploys to Vercel as-is: `static/` is served as the website and `api/index.py` is a Python function that downloads fresh data and returns it for `/api/snapshot` and `/api/node`. Vercel's CDN caches each response for 5 minutes, so the site stays fast and the data stays at most about 5 minutes old.

```bash
npx vercel deploy --prod
```

`vercel.json` pins the function to Vercel's Mumbai region (`bom1`), because Bybit refuses connections from US servers. Pick another non-US region if you prefer.

## Data sources

All free, no API keys:

- **Crypto prices, funding rates, open interest**: Bybit public API
- **Stocks, dollar index, yields, VIX, gold, oil, copper, FX**: Yahoo Finance chart API
- **Market caps, BTC dominance, coin logos**: CoinGecko public API
- **News**: RSS feeds from Cointelegraph, Decrypt, The Block, CoinDesk, CNBC and the Federal Reserve

## How the numbers work

- **Correlation** is measured on daily returns over 30, 90 or 180 days. Pairs that mix crypto (trades every day) with stocks (weekdays only) use only the days both traded. +1 means always moves together, −1 always opposite, 0 unrelated.
- **"If Bitcoin moves 10%"** is the 90-day beta to BTC × 10. It is labelled *reliable* only when the coin's correlation with BTC is high enough for the number to mean something.
- **Pushing up or down**: a market pushes crypto up when its move today times its correlation with BTC is positive, and only if both the link (|corr| ≥ 0.2) and the move (≥ 0.2%) are big enough to matter.
- **Mood score (0–100)**: a simple blend of today's crypto move, Bitcoin's week, the VIX level and the news tone. It's a summary, not an indicator to trade on.
- **News mood** is a word count of positive and negative words in the headline. It is rough by design.
- **Known links** (what is built on, backed by, or holds what) are hand-written in `universe.py`, with a one-line reason for each. Add coins, links or news keywords there.

## Project layout

```
server.py      data download, analytics, small HTTP server (stdlib + numpy + pandas)
api/index.py   the same, as a Vercel serverless function
vercel.json    Vercel settings: static site + function, region, rewrites
universe.py    coins, markets, known links, news keywords and feeds
static/        the page (index.html, easy.js, easy.css) and the 3D galaxy (galaxy.html, app.js, style.css)
static/vendor  three.js r147 and its examples (MIT licence)
```

## Disclaimer

This describes the recent past. It is not a prediction and not financial advice.

## Licence

MIT. three.js is © its authors, MIT licence.
