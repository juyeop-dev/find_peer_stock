"""Collect recent completed regular-session closes independently of financials."""

import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, time, timedelta, timezone
import gzip
import json
from pathlib import Path
from urllib.parse import urlencode

from generate_semiconductor_data import KST, classified_seeds
from market_closures import load_scheduled_closures
from stock_chart_history import MARKETS, ROOT, parse_yahoo, yahoo_symbol
from stock_information import fetch_json


DESTINATION = ROOT / "data/stock-daily-closes"
ROSTER = ROOT / "data/chart-audit/roster.json"
LISTINGS = DESTINATION / "listings.json"
RECENT_RANGE = "3mo"
KOREA_REFRESH_AFTER = time(15, 50)  # Allow 20 minutes for delayed regular-session quotes.


def market_for(ticker):
    # Some seed and sector listings have no market field.
    return "korea" if ticker.endswith((".KS", ".KQ")) else "international"


def collection_markets(requested, now):
    markets = {"korea", "international"} if requested == "all" else {requested}
    if "korea" in markets:
        local = now.astimezone(KST)
        closures = load_scheduled_closures(ROOT / "data/market-closures", set(MARKETS))
        if (local.weekday() >= 5 or local.time() < KOREA_REFRESH_AFTER
                or any(row["market"] == "korea" and row["date"] == local.date().isoformat() for row in closures)):
            markets.remove("korea")
            print(f"Skipping Korea outside the post-close collection window ({local.isoformat()}).")
    return markets


def read_roster(path):
    roster = json.loads(path.read_text(encoding="utf-8"))
    rows = roster["rows"] if isinstance(roster, dict) else roster
    if path == ROSTER:
        rows += classified_seeds()
        sector_path = ROOT / "data/sectors/index.json"
        if sector_path.exists():
            rows += json.loads(sector_path.read_text(encoding="utf-8"))["stocks"]
        if LISTINGS.exists():
            rows += json.loads(LISTINGS.read_text(encoding="utf-8"))
    listed = {}
    for row in rows:
        ticker = row["ticker"].upper()
        if ticker.isascii() and ticker:
            listed[ticker] = {**listed.get(ticker, {}), **row}
    return listed


def provider_symbols(rows):
    listings = defaultdict(list)
    for ticker, row in rows.items():
        symbol = yahoo_symbol(ticker)
        source = row.get("source_symbol", "")
        if not symbol and ticker.startswith("EURONEXT:"):
            code = ticker.split(":", 1)[1]
            if source in {code + suffix for suffix in (".PA", ".AS", ".BR", ".LS")}:
                symbol = source
        if symbol:
            listings[symbol].append(ticker)
    return listings


def get_batch(symbols):
    query = urlencode({"symbols": ",".join(symbols), "range": RECENT_RANGE, "interval": "1d"})
    response = fetch_json("https://query1.finance.yahoo.com/v7/finance/spark?" + query)
    listings = {}
    for item in response.get("spark", {}).get("result", []):
        symbol = item.get("symbol")
        if symbol not in symbols:
            continue
        try:
            result = parse_yahoo({"chart": {"result": item["response"]}}, symbol)
        except (IndexError, KeyError, TypeError, ValueError):
            continue
        if len(result["prices"]) >= 2:
            listings[symbol] = {"currency": result["currency"], "closes": [[day, close] for day, close, _ in result["prices"]]}
    return listings


def write_snapshots(output, listed, observed, today, markets):
    close_window = (today - timedelta(days=100)).isoformat()
    counts = []
    for shard in "0123456789abcdef":
        path = output / f"{shard}.json.gz"
        old = json.loads(gzip.decompress(path.read_bytes())) if path.exists() else {}
        # Shards mix markets. Only expire records belonging to this run.
        records = {ticker: value for ticker, value in old.items()
                   if market_for(ticker) not in markets
                   or (ticker in listed and value["closes"][-1][0] >= close_window)}
        for ticker, value in observed.items():
            if format(ord(ticker[0]) & 15, "x") != shard:
                continue
            saved = records.get(ticker)
            if not saved or value["closes"][-1][0] >= saved["closes"][-1][0]:
                records[ticker] = value
        output.mkdir(parents=True, exist_ok=True)
        raw = json.dumps(records, separators=(",", ":"), sort_keys=True, allow_nan=False).encode()
        compressed = gzip.compress(raw, compresslevel=6, mtime=0)
        if not path.exists() or path.read_bytes() != compressed:
            target = path.with_suffix(".tmp")
            target.write_bytes(compressed)
            target.replace(path)
        counts.append(len(records))
    return sum(counts)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--roster", type=Path, default=ROSTER)
    parser.add_argument("--output", type=Path, default=DESTINATION)
    parser.add_argument("--market", choices=("all", "korea", "international"), default="all")
    args = parser.parse_args()
    now = datetime.now(timezone.utc)
    markets = collection_markets(args.market, now)
    if not markets:
        return
    rows = read_roster(args.roster)
    by_symbol = provider_symbols(rows)
    if not by_symbol:
        raise SystemExit("The configured roster has no supported Yahoo listings.")
    symbols = sorted(symbol for symbol in by_symbol if market_for(symbol) in markets)
    if not symbols:
        print("No listings in the selected markets.")
        return
    batches = [symbols[start:start + 20] for start in range(0, len(symbols), 20)]
    observations = {}
    failures = []
    with ThreadPoolExecutor(max_workers=8) as pool:
        for start in range(0, len(batches), 24):
            group = batches[start:start + 24]
            futures = [pool.submit(get_batch, batch) for batch in group]
            for future in futures:
                try:
                    observations.update(future.result())
                except (OSError, ValueError) as error:
                    failures.append(str(error))
    if len(observations) < len(symbols) * 0.8 or len(failures) > len(batches) * 0.05:
        raise SystemExit(f"Too few regular-session responses: {len(observations)}/{len(symbols)} symbols, {len(failures)} failed batches. {failures[:3]}")
    observed = {ticker: value for symbol, value in observations.items() for ticker in by_symbol[symbol]}
    retained = write_snapshots(args.output, rows, observed, now.date(), markets)
    print(f"Checked {len(symbols)} symbols, matched {len(observed)}, retained {retained}, failed batches {len(failures)}")


if __name__ == "__main__":
    main()
