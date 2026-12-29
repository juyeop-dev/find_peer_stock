"""Verify a release, resuming only completed checks with identical inputs."""
import argparse
from datetime import date, timedelta
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import time

import audit_publication_2012
import audit_publication_2013
import pages_data
from publication_readers import load, load_published_sector_day, load_sector_listing
from publication_stocks import EARLY, verify_financials, verify_prices
from stock_chart_history import ROOT


REBOUNDS = pages_data.REBOUND_SESSIONS
YEARS = pages_data.HISTORY_YEARS


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def file_digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def hashes(directory, pattern):
    return {p.relative_to(directory).as_posix(): file_digest(p) for p in directory.glob(pattern) if p.is_file()}


def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(value, sort_keys=True, ensure_ascii=False), encoding="utf8")
    temp.replace(path)


class Checks:
    """Only completed units are persisted. A failed unit never authenticates its inputs."""

    def __init__(self, path, version, force=False):
        self.path = path
        self.version = version
        self.done = {}
        self.events = []
        if not force and path.exists():
            try:
                saved = json.loads(path.read_bytes())
                if saved["version"] == version and isinstance(saved["done"], dict):
                    self.done = saved["done"]
            except (ValueError, TypeError, KeyError):
                pass

    def run(self, name, inputs, check):
        key = digest(inputs)
        old = self.done.get(name)
        start = time.monotonic()
        state = "failed"
        try:
            if isinstance(old, dict) and old.get("key") == key and "result" in old and old.get("checksum") == digest([key, old["result"]]):
                state = "reused"
                return old["result"]
            result = check()
            self.done[name] = {"key": key, "result": result, "checksum": digest([key, result])}
            save(self.path, {"version": self.version, "done": self.done})
            state = "passed"
            return result
        finally:
            elapsed = round(time.monotonic() - start, 2)
            self.events.append({"check": name, "result": state, "seconds": elapsed})
            print(f"{name} {state} {elapsed}s", flush=True)


def stock_checks(public, files, checks):
    # Older readers prefer plain JSON while current readers prefer compressed
    # curves. Reject ambiguous aliases instead of verifying just one of them.
    for name in files:
        if name.startswith(("data/stock-history/", "data/stock-information/")) and name.endswith(".json.gz"):
            stem = name.removesuffix(".json.gz")
            assert stem + ".json" not in files, name
            if stem.endswith((".delta-v1", ".delta-v2")):
                base = stem.rsplit(".", 1)[0]
                plain = base + ".json"
                assert not all(f"{base}.delta-v{v}.json.gz" in files for v in (1, 2)), name
                assert plain not in files and plain + ".gz" not in files, name
    source = ROOT / "data"
    proof = source / "information-audit"
    price_inputs = {
        "sources": hashes(source / "stock-history", "*.gz"),
        "output": {p: v for p, v in files.items() if p.startswith("data/stock-history/")},
        "profiles": (public / "sectors/profiles.json.gz").is_file(),
        "sectors": hashes(source / "sectors/daily", "*.json.gz"),
        "calendar": file_digest(source / "market-closures/2014.json"),
        "proof": [file_digest(proof / path) for path in (
            *(f"{year}/price-collection.json" for year in EARLY),
            "2014/source-price-calendar.json.gz", "2014/coverage-results.json",
            "2014/taiwan-official-recovery-2014-12-27.json")],
    }
    prices = checks.run("prices", price_inputs, lambda: verify_prices(public))
    financial_inputs = {
        "sources": hashes(source / "stock-information", "*.gz"),
        "output": {p: v for p, v in files.items() if p.startswith("data/stock-information/")},
        "proof": [file_digest(proof / f"{year}/sec-applied.json") for year in EARLY]
                 + [file_digest(proof / "reported-history.json")],
    }
    financials = checks.run("financials", financial_inputs, lambda: verify_financials(public))
    return prices, financials


def annual_inputs(public, files, generated):
    # Date-partitioned reports can be reused independently. Shared data stays
    # outside this cache and is checked every run, including cross-year histories.
    years = {y: {"calendar": file_digest(ROOT / f"data/market-closures/{y}.json"),
                 "output": {}, "sources": {}, "index": {}} for y in YEARS}
    for name, value in files.items():
        match = re.fullmatch(r"data/(new-highs|turnover)/.+/(\d{4})-.*\.json(?:\.gz)?", name)
        if match and (year := int(match[2])) in years:
            years[year]["output"][name] = value
    for kind in ("new-highs", "turnover"):
        rows = load(public / kind / "index.json")["reports"]
        for year in (*EARLY, 2013):
            years[year]["index"][kind] = [(r["market"], r["date"]) for r in rows if r["date"].startswith(f"{year}-")]
        for directory, selected in ((ROOT / "data" / kind / "reports", (*EARLY, 2013)), (generated / kind, REBOUNDS)):
            for path in directory.rglob("*.json*"):
                if path.name[:4].isdigit() and (year := int(path.name[:4])) in selected:
                    years[year]["sources"][path.relative_to(directory.parent).as_posix()] = file_digest(path)
    return {y: digest(inputs) for y, inputs in years.items()}


def boundary_keys(keys, year):
    return [keys.get(y) for y in (year - 1, year, year + 1)]


def generated_reports(public, generated, year):
    config = load(ROOT / f"data/market-closures/{year}.json")
    weekdays = {str(day) for i in range((date(year + 1, 1, 1) - date(year, 1, 1)).days)
                if (day := date(year, 1, 1) + timedelta(days=i)).weekday() < 5}
    expected = sum(len((weekdays | set(row.get("additional_open_dates", {}))) - set(row["dates"]))
                   for row in config["markets"])
    counts = {}
    for kind in ("new-highs", "turnover"):
        count = 0
        for path in (generated / kind).rglob(f"{year}-*.json"):
            relative = path.relative_to(generated)
            assert load(public / relative.with_suffix(".json.gz")) == load(path), relative
            count += 1
        assert count == expected, (year, kind, count, expected)
        counts[kind] = count
    return counts


def verify_parts(public):
    calendar = load(public / "investors/calendar.json.gz")
    rows = []
    for year, version in sorted(calendar["files"].items()):
        part = public / "investors" / f"{year}.json.gz"
        assert file_digest(part) == version
        days = load(part)
        assert all(day["date"].startswith(year + "-") for day in days)
        rows.extend(days)
    assert rows == load(public / "investors/index.json")["history"]
    assert calendar["sessions"] == [[r["date"], r["fetched_at"], len(r["markets"])] for r in rows]
    for kind in ("new-highs", "turnover"):
        original = load(public / kind / "index.json")
        for market in original["markets"]:
            key = market["id"]
            versions = load(public / "versions" / f"{key}.json")
            name = f"{kind}/{key}.json.gz"
            assert file_digest(public / name) == versions[name]
            for path in (public / kind / "history" / key).glob("*.json.gz"):
                assert file_digest(path) == versions[path.relative_to(public).as_posix()]
            part = load(public / name)
            for field in ("reports", "closures"):
                assert part[field] == [r for r in original.get(field, []) if r["market"] == key], (kind, key, field)


def verify_shared(public):
    verify_parts(public)
    source = ROOT / "data"
    histories = {}
    for kind in ("credit", "investors"):
        snapshot = load(source / kind / "index.json")
        assert load(public / kind / "index.json") == snapshot, kind
        histories[kind] = snapshot["history"]
    assert load(public / "chart-replay/markets.json") == load(source / "chart-replay/markets.json")
    by_ticker = {s["ticker"]: s for s in load(public / "semiconductor/index.json")["stocks"]}
    for row in load(source / "semiconductor/index.json")["stocks"]:
        assert by_ticker[row["ticker"]]["history"] == row["history"], row["ticker"]
    compact = (public / "sectors/profiles.json.gz").is_file() or (public / "stock-history/korea-daily/index.json").is_file()
    reader = load_sector_listing if compact else load
    days = list((source / "sectors/daily").glob("*.json.gz"))
    for path in days:
        assert load_published_sector_day(public / "sectors", path.name[:10]) == reader(path), path.name
    assert load(public / "sectors/index.json") == reader(source / "sectors/index.json")
    return histories, len(days), len(by_ticker)


def audit(site, generated, checks, files):
    public = site / "data"
    prices, financials = stock_checks(public, files, checks)
    keys = annual_inputs(public, files, generated)
    results = {}
    for year in (*EARLY, 2013):
        def reports(check):
            return checks.run(f"reports-{year}", boundary_keys(keys, year), check)
        stock = {"financials": financials["annual"][str(year)]}
        if year == 2013:
            results[year] = audit_publication_2013.audit(public, stocks=stock, reports=reports)
        else:
            stock["prices"] = prices["annual"][str(year)]
            results[year] = audit_publication_2012.audit(public, year, stocks=stock, reports=reports)
    histories, days, tickers = verify_shared(public)
    for year, expected in REBOUNDS.items():
        counts = checks.run(f"reports-{year}", boundary_keys(keys, year),
                            lambda: generated_reports(public, generated, year))
        counts = dict(counts)
        for kind, rows in histories.items():
            counts[kind] = sum(r["date"].startswith(f"{year}-") for r in rows)
        counts["semiconductor_histories"] = tickers
        if year <= 2015:
            counts["sector_listing_archives"] = days
        if year <= 2016:
            counts["information_snapshots"] = financials["information_snapshots"]
            counts["continuous_stock_histories"] = prices["totals"]["continuous_stock_histories"]
        if year == 2014:
            counts.update(prices["totals"])
        root = ROOT / "data/rebounds/reports"
        paths = list((root / "korea").glob(f"{year}_*/*.json"))
        for path in paths:
            relative = path.relative_to(root)
            assert load(public / "rebounds" / relative) == load(path), relative
        assert len(paths) == expected, (year, len(paths))
        counts["rebound_sessions"] = len(paths)
        results[year] = counts
    return results


def main():
    if not __debug__:
        raise RuntimeError("Publication checks require enabled Python assertions")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", type=Path, default=ROOT / "frontend/dist")
    parser.add_argument("--generated", type=Path, default=ROOT / "data/generated")
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--full", action="store_true")
    parser.add_argument("--manifest-sha256")
    args = parser.parse_args()
    version = digest([sys.version, hashes(ROOT / "scripts", "**/*.py"), hashes(ROOT / "scripts", "**/*.mjs"),
                      hashes(ROOT / "shared", "**/*.mjs"), hashes(ROOT / "frontend", "vite.config.*"),
                      hashes(ROOT / "frontend/build", "**/*.mjs"), hashes(ROOT / "frontend", "package*.json")])
    checks = Checks(args.state, version, args.full)
    site = args.site
    report = {"status": "failed", "checks": checks.events, "version": version}
    start = time.monotonic()
    try:
        files = pages_data.file_hashes(site)
        if args.manifest_sha256:
            manifest = site / pages_data.MANIFEST
            assert file_digest(manifest) == args.manifest_sha256, "Unexpected Pages manifest"
            assert json.loads(manifest.read_bytes())["files"] == files, "Candidate files differ from build"
        assert "index.html" in files
        size = sum((site / name).stat().st_size for name in files)
        if (site / pages_data.MANIFEST).exists():
            size += (site / pages_data.MANIFEST).stat().st_size
        assert size < 1024**3, size
        report.update(artifact_files=len(files), artifact_bytes=size, manifest_sha256=args.manifest_sha256,
                      run=os.getenv("GITHUB_RUN_ID"), attempt=os.getenv("GITHUB_RUN_ATTEMPT"))
        report["years"] = audit(site, args.generated, checks, files)
        report["status"] = "passed"
    except Exception as exc:
        report["error"] = f"{type(exc).__name__} {str(exc)[:250]}"
        raise
    finally:
        report["seconds"] = round(time.monotonic() - start, 2)
        save(args.report, report)
        print(f"Publication {report['status']} in {report['seconds']}s", flush=True)


if __name__ == "__main__":
    main()
