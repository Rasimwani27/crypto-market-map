#!/usr/bin/env sh
# Starts Crypto Market Map and opens the page.
cd "$(dirname "$0")"
(sleep 3; (xdg-open http://127.0.0.1:43210/ || open http://127.0.0.1:43210/) >/dev/null 2>&1) &
exec python3 server.py
