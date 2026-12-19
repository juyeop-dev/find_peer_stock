"""Collect recent completed regular-session closes independently of financials."""

import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, time, timedelta, timezone
import gzip
import json
import os
from pathlib import Path
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

from generate_semiconductor_data import classified_seeds
from market_closures import load_scheduled_closures
from stock_chart_history import MARKETS, ROOT, parse_yahoo, yahoo_symbol
from stock_information import fetch_json


DESTINATION = ROOT / "data/stock-daily-closes"
ROSTER = ROOT / "data/chart-audit/roster.json"
LISTINGS = DESTINATION / "listings.json"
RECENT_RANGE = "3mo"
CLOSE_TIMES = json.loads((ROOT / "automation/refresh-scheduler/src/close-times.json").read_text(encoding="utf-8"))
MARKET_GROUPS = {*CLOSE_TIMES, "other"}
MIN_COVERAGE = 0.8


def market_for(ticker):
    # Both archive keys (XETR:SAP) and provider symbols (SAP.DE) must agree.
    if ticker.startswith(("XETR:", "XETRA:", "LSE:", "SIX:", "EURONEXT:")):
        return "europe"
    if ticker.endswith((".KS", ".KQ")):
        return "korea"
    if ticker.endswith(".T"):
        return "japan"
    if ticker.endswith((".SS", ".SZ")):
        return "china"
    if ticker.endswith((".DE", ".L", ".SW", ".PA", ".AS", ".BR", ".LS")):
        return "europe"
    if ticker.endswith((".TW", ".TWO", ".HK")):
        return "other"
    return "us"


def collection_sessions(requested, now):
    groups = {"all": MARKET_GROUPS, "international": MARKET_GROUPS - {"korea"}, "auto": set(CLOSE_TIMES)}
    markets = groups.get(requested, {requested})
    closures = {(row["market"], row["date"]) for row in
                load_scheduled_closures(ROOT / "data/market-closures", set(MARKETS))}
    sessions = {}
    for market in sorted(markets):
        if market == "other":
            sessions[market] = now.date().isoformat()
            continue
        schedule = CLOSE_TIMES[market]
        local = now.astimezone(ZoneInfo(schedule["zone"]))
        day = local.date().isoformat()
        if (local.weekday() < 5 and local.time() >= time.fromisoformat(schedule["after"])
                and (market, day) not in closures):
            sessions[market] = day
    return sessions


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


def collect_symbols(symbols):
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
    if len(observations) < len(symbols) * MIN_COVERAGE or len(failures) > len(batches) * 0.05:
        raise ValueError(f"Too few regular-session responses: {len(observations)}/{len(symbols)} symbols, {len(failures)} failed batches. {failures[:3]}")
    return observations


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--roster", type=Path, default=ROSTER)
    parser.add_argument("--output", type=Path, default=DESTINATION)
    parser.add_argument("--market", choices=("all", "international", "auto", *sorted(MARKET_GROUPS)), default="all")
    args = parser.parse_args()
    now = datetime.now(timezone.utc)
    sessions = collection_sessions(args.market, now)
    status = args.output / "last-success.json"
    completed = {}
    if args.market == "auto" and status.exists():
        completed = json.loads(status.read_text(encoding="utf-8"))
        sessions = {market: day for market, day in sessions.items() if completed.get(market) != day}
    if not sessions:
        print("No pending post-close sessions.")
        return
    rows = read_roster(args.roster)
    by_symbol = provider_symbols(rows)
    if not by_symbol:
        raise SystemExit("The configured roster has no supported Yahoo listings.")
    observations, errors, refreshed = {}, [], set()
    for market, day in sessions.items():
        symbols = sorted(symbol for symbol in by_symbol if market_for(symbol) == market)
        if not symbols:
            continue
        try:
            values = collect_symbols(symbols)
        except ValueError as error:
            errors.append(f"{market}: {error}")
            continue
        current = sum(value["closes"][-1][0] == day for value in values.values())
        print(f"{market} {day}: {len(values)}/{len(symbols)} histories, {current} current closes")
        # Historical rows alone are not evidence of a confirmed close.
        if args.market == "auto" and not current:
            errors.append(f"{market}: no confirmed closes for {day}")
            continue
        observations.update(values)
        refreshed.add(market)
        if current >= len(values) * MIN_COVERAGE:
            completed[market] = day
        elif args.market == "auto":
            print(f"{market}: partial coverage, keeping confirmed data and allowing a retry.")
    if refreshed:
        observed = {ticker: value for symbol, value in observations.items() for ticker in by_symbol[symbol]}
        retained = write_snapshots(args.output, rows, observed, now.date(), refreshed)
        print(f"Retained {retained} listings.")
        if args.market == "auto":
            status.write_text(json.dumps(completed, sort_keys=True) + "\n", encoding="utf-8")
        # Only publish once all shards were written, even on partial market failures.
        if output := os.getenv("GITHUB_OUTPUT"):
            with open(output, "a", encoding="utf-8") as stream:
                print("snapshots_ready=true", file=stream)
    if errors:
        raise SystemExit("\n".join(errors))


if __name__ == "__main__":
    main()
