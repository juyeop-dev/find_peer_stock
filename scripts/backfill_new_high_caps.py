"""Build the dated cap supplement once. Normal builds use only the committed gzip.

Use --history for the existing tmp_YEAR and tmp_korea_recalculation archives.
--latest is a directory with a pinned marcap-2026.parquet and .source.json.
--snapshot optionally supplies the final sessions checked against TradingView.
"""
import argparse
from collections import Counter
import gzip
import hashlib
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "data"


def read(path):
    raw = path.read_bytes()
    return json.loads(gzip.decompress(raw) if path.suffix == ".gz" else raw)


def krx_rows(root, latest, year):
    if year <= 2012:
        yield from read(root / f"tmp_{year}/sources/krx-rows.json")
        return
    import pyarrow.parquet as pq

    directory = latest if year == 2026 else root / "tmp_korea_recalculation/source"
    source = directory / f"marcap-{year}.parquet"
    if hashlib.sha256(source.read_bytes()).hexdigest() != read(source.with_suffix(".source.json"))["sha256"]:
        raise ValueError(f"KRX checksum mismatch: {source}")
    columns = ["Date", "Code", "Market", "Stocks", "Close", "Marcap"]
    for batch in pq.ParquetFile(source).iter_batches(columns=columns):
        yield from batch.to_pylist()


def krx_caps(root, latest, year, reports):
    targets = {(day, row["ticker"][:6]): row for day, report in reports.items() for row in report["entries"]}
    output = {}
    for row in krx_rows(root, latest, year):
        day, code = str(row["Date"])[:10], row["Code"]
        entry = targets.get((day, code))
        if not entry:
            continue
        board = "KOSDAQ" if row["Market"].startswith("KOSDAQ") else row["Market"].strip()
        if board != entry["exchange"]:
            continue
        value = row["Marcap"]
        if not value or not row["Close"] or not row["Stocks"] or min(value, row["Close"], row["Stocks"]) <= 0:
            continue
        if not math.isclose(value, row["Close"] * row["Stocks"], rel_tol=1e-10, abs_tol=1):
            raise ValueError(f"KRX amount mismatch: {day} {code}")
        key = (day, code)
        if key in output:
            raise ValueError(f"Duplicate KRX listing: {key}")
        output[key] = int(value)
    return output


def dated_archive(day, wanted):
    # A listing may have changed boards. Only accept previously validated matches
    # with an explicit valuation date and the exact archived exchange and ticker.
    files = [ROOT / "sectors/daily" / f"{day}.json.gz"]
    files.extend(ROOT / kind / "reports/korea" / day[:7].replace("-", "_") / f"{day}.json"
                 for kind in ("turnover", "rebounds"))
    result = {}
    for path in files:
        if not path.exists():
            continue
        report = read(path)
        if report["date"] != day:
            raise ValueError(f"Wrong archive date: {path}")
        for row in report.get("stocks", report.get("entries", [])):
            key = row["exchange"], row["ticker"]
            value = row.get("market_cap")
            if key not in wanted or row.get("market_cap_date") != day or not value or value <= 0:
                continue
            if result.setdefault(key, int(value)) != int(value):
                raise ValueError(f"Conflicting KRX amounts: {day} {key}")
    return result


def scanner_caps(market, day, snapshot):
    result = {}
    path = ROOT / "turnover/reports" / market / day[:7].replace("-", "_") / f"{day}.json"
    if path.exists():
        report = read(path)
        meta = report.get("source_metadata", {})
        if (report["date"] == day and report["market"] == market
                and meta.get("provider") == "TradingView public scanner"):
            for row in report["entries"]:
                symbol = row.get("source_symbol", "")
                if meta.get("latest_session_by_exchange", {}).get(symbol.split(":")[0]) != day:
                    continue
                result[symbol] = (row["price"], row.get("market_cap"),
                                  row.get("market_cap_currency") or row["currency"], meta["fetched_at"])
    if snapshot.get("day") == day:
        from new_high_sources.tradingview import _CONFIG, _bar_date
        for symbol, row in snapshot["rows"].items():
            zone = _CONFIG[market][1][symbol.split(":")[0]]
            if str(_bar_date(row, zone)) != day:
                raise ValueError(f"Scanner session mismatch: {symbol} {day}")
            result.setdefault(symbol, (row["close"], row["market_cap_basic"],
                                       row["fundamental_currency_code"], snapshot["fetched_at"]))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--history", type=Path, required=True)
    parser.add_argument("--latest", type=Path, required=True)
    parser.add_argument("--snapshot", type=Path)
    args = parser.parse_args()
    snapshots = read(args.snapshot) if args.snapshot else {}
    result = {}
    for market in ("korea", "us", "taiwan", "china", "japan", "europe"):
        counts = Counter()
        sessions = {}
        for year in [*range(1998, 2025), 2026] if market == "korea" else [2026]:
            paths = sorted((ROOT / "new-highs/reports" / market).glob(f"{year}-*.json"))
            reports = {p.stem: read(p) for p in paths}
            krx = krx_caps(args.history, args.latest, year, reports) if market == "korea" else {}
            for day, report in reports.items():
                rows = report["entries"]
                missing = {(r["exchange"], r["ticker"]) for r in rows if (day, r["ticker"][:6]) not in krx}
                saved = dated_archive(day, missing) if market == "korea" and missing else {}
                scanner = scanner_caps(market, day, snapshots.get(market, {})) if day >= "2026-09-01" else {}
                for row in rows:
                    ticker, exchange = row["ticker"], row["exchange"]
                    value = krx.get((day, ticker[:6])) or saved.get((exchange, ticker))
                    if value:
                        cap = dict(date=day, market_cap=value, market_cap_currency="KRW", source="KRX")
                    else:
                        item = scanner.get(row.get("source_symbol"))
                        if not item or not item[1] or item[1] <= 0 or not row.get("session_close"):
                            continue
                        if not math.isclose(row["session_close"], item[0], rel_tol=1e-7):
                            continue
                        cap = dict(date=day, market_cap=item[1], market_cap_currency=item[2],
                                   source="TradingView", fetched_at=item[3])
                    sessions.setdefault(day, {})[exchange + ":" + ticker] = cap
                    counts[cap["source"]] += 1
        result[market] = sessions
        print(market, counts, flush=True)
    raw = json.dumps(result, separators=(",", ":"), sort_keys=True, allow_nan=False).encode()
    (ROOT / "new-highs/session-caps.json.gz").write_bytes(gzip.compress(raw, compresslevel=9, mtime=0))


if __name__ == "__main__":
    main()
