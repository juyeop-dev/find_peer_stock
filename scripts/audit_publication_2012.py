"""Compare a historical release with its canonical records."""
import argparse
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import quote

from archive_paths import monthly_report_path
from publication_readers import load, load_published_sector_day
from stock_chart_history import ROOT


def audit_reports(public, year, calendars):
    source = ROOT / "data"
    result = {}
    prefix = f"{year}-"
    korea = calendars["korea"]
    for kind, fields in {
        "new-highs": ("ticker", "session_close", "change_pct", "currency", "high_type"),
        "turnover": ("ticker", "price", "turnover", "change_pct", "currency"),
    }.items():
        index = load(public / kind / "index.json")["reports"]
        counts = {}
        for market, official in calendars.items():
            indexed = {item["date"] for item in index if item["market"] == market and item["date"].startswith(prefix)}
            canonical_root = source / kind / "reports" / market
            pattern = f"{year}_*/*.json" if kind == "turnover" else f"{year}-*.json"
            if not indexed and not any(canonical_root.glob(pattern)):
                continue
            assert indexed == official, (kind, market, sorted(indexed ^ official))
            counts[market] = len(indexed)
            for day in indexed:
                if kind == "turnover":
                    canonical = monthly_report_path(source / kind / "reports", market, day)
                    exposed = monthly_report_path(public / kind, market, day)
                else:
                    canonical = source / kind / "reports" / market / f"{day}.json"
                    exposed = public / kind / market / f"{day}.json"
                original, published = load(canonical), load(exposed)
                assert original["date"] == published["date"] == day and published["market"] == market
                for before, after in zip(original["entries"], published["entries"], strict=True):
                    assert all(before.get(key) == after.get(key) for key in fields), (kind, market, day, before["ticker"])
        assert counts.get("korea") == len(korea), (kind, counts)
        if year <= 2011:
            assert set(counts) == set(calendars), (kind, counts)
        result[kind] = counts
    return result


def audit(public, year=2012, *, stocks=None, reports=None):
    prefix = f"{year}-"
    source = ROOT / "data"
    audit_root = source / f"information-audit/{year}"
    calendar = load(source / f"market-closures/{year}.json")
    weekdays = {str(day) for offset in range((date(year + 1, 1, 1) - date(year, 1, 1)).days)
                if (day := date(year, 1, 1) + timedelta(days=offset)).weekday() < 5}
    calendars = {row["market"]: (weekdays | row.get("additional_open_dates", {}).keys()) - row["dates"].keys()
                 for row in calendar["markets"]}
    korea = calendars["korea"]
    result = {}
    check = lambda: audit_reports(public, year, calendars)
    result.update(reports(check) if reports else check())

    for day in korea:
        original = load(source / "sectors/daily" / f"{day}.json.gz")
        exposed = load_published_sector_day(public / "sectors", day)
        assert original["date"] == exposed["date"] == day
        for before, after in zip(original["stocks"], exposed["stocks"], strict=True):
            assert all(before.get(key) == after.get(key) for key in ("ticker", "price", "turnover", "market_cap")), day
        assert load(monthly_report_path(source / "rebounds/reports", "korea", day)) == load(
            monthly_report_path(public / "rebounds", "korea", day)), day

    for kind in ("investors", "credit"):
        canonical = load(source / kind / "index.json")["history"]
        assert canonical == load(public / kind / "index.json")["history"], kind
        selected = {row["date"] for row in canonical if row["date"].startswith(prefix)}
        if kind == "investors":
            assert selected == korea
            for row in canonical:
                if row["date"] not in selected:
                    continue
                assert {m["market"] for m in row["markets"]} == {"KOSPI", "KOSDAQ"}
                for market in row["markets"]:
                    assert market["index"]["date"] == market["date"] == row["date"]
                    if year < 2005:
                        assert market["flow_unavailable"] and market["investors"] == market["details"] == []
                    else:
                        assert len(market["investors"]) == 4 and market["details"]
            close_only = {
                row["date"] for row in canonical if row["date"] in selected
                for market in row["markets"] if market["market"] == "KOSPI"
                and market["index"]["close"] > 0
                and all(market["index"][key] is None for key in ("open", "high", "low"))
            }
        else:
            assert len(selected) == {1998: 147, 1999: 296, 2000: 295, 2001: 297, 2002: 271, 2003: 248, 2004: 250, 2005: 250, 2006: 248, 2007: 247, 2008: 249, 2009: 254, 2010: 252, 2011: 249, 2012: 249}[year]
        result[kind] = len(selected)

    if stocks is not None:
        result.update(stocks)
    else:
        listings, periods = 0, 0
        for path in sorted((source / "stock-information").glob("[0-9a-f].json.gz")):
            for ticker, row in load(path).items():
                original = [entry for entry in row["financials"] if entry["period_end"].startswith(prefix)]
                if not original:
                    continue
                name = quote(ticker, safe="").replace("%", "~")
                exposed = load(public / "stock-information" / f"{name}.json")
                assert original == [entry for entry in exposed["financials"] if entry["period_end"].startswith(prefix)], ticker
                listings += 1
                periods += len(original)
        financials = load(audit_root / "sec-applied.json")
        assert listings >= financials["listings"] and periods >= financials["periods"], (listings, periods)
        result["financials"] = {"listings": listings, "periods": periods}
        updated, prices = 0, 0
        collection = load(audit_root / "price-collection.json")
        benchmarks = collection.get("verified_key_listings", {}).copy()
        for path in sorted((source / "stock-history").glob("[0-9a-f].json.gz")):
            for ticker, row in load(path).items():
                extended = bool(row.get(f"historical_{year}_extension"))
                # Include older points already present in the baseline for 1998 through 2009.
                if year > 2009 and not extended and ticker not in benchmarks:
                    continue
                original = [point for point in row["prices"] if point[0].startswith(prefix)]
                if ticker in benchmarks:
                    expected = benchmarks.pop(ticker)
                    assert len(original) == expected, ticker
                if not original and not extended:
                    continue
                name = quote(ticker, safe="").replace("%", "~")
                exposed = load(public / "stock-history" / f"{name}.json")
                assert original == [point for point in exposed["prices"] if point[0].startswith(prefix)], ticker
                prices += len(original)
                updated += int(extended)
        assert not benchmarks, sorted(benchmarks)
        assert updated > 0
        result["prices"] = {"updated_listings": updated, "published_observations": prices}
    replay = load(public / "chart-replay/markets.json")["markets"]
    assert replay == load(source / "chart-replay/markets.json")["markets"]
    kospi = next(row for row in replay if row["ticker"] == "^KS11")
    # Require both the original index and the annual audit to document
    # every close-only day. Never manufacture a candle from a lone close.
    proof = load(audit_root / "replay.json")
    assert close_only == set(proof["^KS11"].get("omitted_no_range", []))
    candle_dates = [row["date"] for row in kospi["bars"] if row["date"].startswith(prefix)]
    assert sorted(korea - close_only) == candle_dates
    assert len(candle_dates) == proof["^KS11"]["observations"]
    gold = next(row for row in replay if row["ticker"] == "GC=F")
    gold_count = sum(row["date"].startswith(prefix) for row in gold["bars"])
    assert gold_count >= proof["GC=F"]["observations"]
    result["replay"] = {"^KS11": len(candle_dates), "GC=F": gold_count}
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--public", type=Path, default=ROOT / "frontend/public/data")
    parser.add_argument("--year", type=int, choices=(1998, 1999, 2000, 2001, 2002, 2003, 2004, 2005, 2006, 2007, 2008, 2009, 2010, 2011, 2012), default=2012)
    args = parser.parse_args()
    print(audit(args.public, args.year), flush=True)
