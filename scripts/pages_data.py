"""Plan and assemble GitHub Pages releases using a verified published snapshot."""

import argparse
import gzip
import hashlib
import json
import math
import os
import re
import subprocess
import tarfile
from datetime import date, datetime
from pathlib import Path, PurePosixPath
from time import time_ns
from urllib.parse import quote, urljoin
from urllib.request import Request, urlopen


MANIFEST = "pages-manifest.json"
# The full audit and live spot checks must cover the same archived years.
EARLY_YEARS = tuple(range(2001, 2013))
REBOUND_SESSIONS = {2014: 245, 2015: 248, 2016: 246, 2017: 243}
HISTORY_YEARS = (*EARLY_YEARS, 2013, *REBOUND_SESSIONS)
CREDIT = "data/credit/index.json"
PUBLIC_CREDIT = f"frontend/public/{CREDIT}"
REPLAY = "data/chart-replay/markets.json"
PUBLIC_REPLAY = f"frontend/public/{REPLAY}"
PACKED_REPLAY = REPLAY + ".gz"
STOCK_INDEX = "data/index.json"
HEX_SHA = re.compile(r"[0-9a-f]{40}")
PUBLISHING_TOOLS = {
    ".github/workflows/deploy-prepared-snapshots.yml",
    ".github/workflows/publish-verified-rollout.yml",
    "scripts/pages-data.sh",
    "scripts/pages_data.py",
    "tests/test_pages_data.py",
}
COLLECTION_OUTPUTS = {
    "data/rebounds/refresh-status.json",
    "data/sectors/calendar.json",
    "data/sectors/index.json",
}


def git(*args):
    return subprocess.check_output(["git", *args])


def source_fingerprint(reused_data=False):
    data = ("data/seed", CREDIT, REPLAY) if reused_data else ("data",)
    inputs = git("ls-tree", "-z", "HEAD", "--", "frontend", "scripts", "shared", *data)
    return hashlib.sha256(inputs).hexdigest()


def release_mode(published):
    if not isinstance(published, str) or not HEX_SHA.fullmatch(published):
        raise ValueError("The Pages manifest has no valid source commit")
    if subprocess.run(["git", "cat-file", "-e", f"{published}^{{commit}}"], capture_output=True).returncode:
        subprocess.run(["git", "fetch", "--no-tags", "--depth=1", "origin", published], check=True)
    changed = git("diff", "--no-renames", "--name-only", "-z", published, "HEAD", "--").decode().split("\0")
    ui = credit = replay = pending_collection = False
    for path in filter(None, changed):
        if path in {CREDIT, PUBLIC_CREDIT}:
            credit = True
        elif path in {REPLAY, PUBLIC_REPLAY}:
            replay = True
        elif path in COLLECTION_OUTPUTS:
            pending_collection = True
        elif path in PUBLISHING_TOOLS or path == "README.md" or path.startswith("docs/"):
            continue
        elif (
            path in {"frontend/index.html", "frontend/tsconfig.json"}
            or path.startswith(("frontend/src/", "frontend/tests/"))
            or path.startswith("frontend/public/") and not path.startswith("frontend/public/data/")
        ):
            ui = True
        else:
            return "full"
    if pending_collection and not (ui or credit or replay):
        return "full"
    return "-".join(name for name, changed in (("ui", ui), ("credit", credit), ("replay", replay))
                    if changed) or "unchanged"


def file_hashes(site, sizes=None):
    files = {}
    for path in site.rglob("*"):
        relative = path.relative_to(site)
        # Match the hidden-file exclusions used by upload-pages-artifact.
        if relative.as_posix() == MANIFEST or any(part.startswith(".") for part in relative.parts):
            continue
        if path.is_symlink():
            raise ValueError(f"Pages cannot publish a symbolic link: {relative}")
        if path.is_file():
            with path.open("rb") as stream:
                files[relative.as_posix()] = hashlib.file_digest(stream, "sha256").hexdigest()
                if sizes is not None:
                    sizes[relative.as_posix()] = os.fstat(stream.fileno()).st_size
    return files


def read_object(raw, label):
    value = json.loads(raw)
    if not isinstance(value, dict):
        raise ValueError(f"{label} must contain a JSON object")
    return value


def quote_index(raw):
    value = read_object(raw, STOCK_INDEX)
    timestamp(value.get("generated_at"))
    stocks = value.get("stocks")
    if not isinstance(stocks, list) or not stocks:
        raise ValueError("The published stock index has no stocks")
    for row in stocks:
        ticker = row.get("ticker") if isinstance(row, dict) else None
        if not isinstance(ticker, str) or row.get("summary_path") != f"data/stocks/{ticker}.json":
            raise ValueError("The published stock index contains an invalid stock summary reference")
    return value


def timestamp(value):
    if not isinstance(value, str):
        raise ValueError("A release timestamp is missing")
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        raise ValueError(f"A release timestamp has no timezone: {value}")
    return parsed


def credit_snapshot(raw):
    value = read_object(raw, CREDIT)
    timestamp(value.get("generated_at"))
    history = value.get("history")
    if value.get("unit") != "KRW million" or not isinstance(history, list) or not history:
        raise ValueError("The credit snapshot needs report rows in KRW millions")
    dates = set()
    previous = ""
    for row in history:
        if not isinstance(row, dict) or not isinstance(day := row.get("date"), str):
            raise ValueError("A credit row is missing its report date")
        if date.fromisoformat(day).isoformat() != day or day <= previous:
            raise ValueError(f"Unsorted, duplicate, or invalid credit report date: {day}")
        balances = [row.get(key) for key in ("total", "kospi", "kosdaq")]
        if any(type(value) not in (int, float) or not math.isfinite(value) or value < 0 for value in balances):
            raise ValueError(f"Invalid credit balance on {day}")
        total, kospi, kosdaq = balances
        if abs(total - kospi - kosdaq) > 1:
            raise ValueError(f"Credit market balances do not sum on {day}")
        dates.add(day)
        previous = day
    if value.get("latest_date") != previous:
        raise ValueError("The credit snapshot has an incorrect latest report date")
    return value, dates


def plan(raw, reuse_published_data=False):
    manifest = read_object(raw, MANIFEST)
    if manifest.get("schema_version") != 1 or not isinstance(manifest.get("files"), dict):
        raise ValueError("Pages manifest has an unsupported format")
    source_commit = manifest.get("source_commit")
    if reuse_published_data:
        if not isinstance(source_commit, str) or not HEX_SHA.fullmatch(source_commit):
            raise ValueError("The Pages manifest has no valid source commit")
        return "ui", manifest
    return release_mode(source_commit), manifest


def prepare(archive, snapshot, live_manifest=None, reuse_published_data=False):
    if reuse_published_data and live_manifest is None:
        raise ValueError("Verified data reuse requires the live Pages manifest")
    with tarfile.open(archive, "r:") as package:
        member = package.getmember(f"./{MANIFEST}")
        if not member.isfile():
            raise ValueError("Pages manifest must be a regular file")
        with package.extractfile(member) as stream:
            raw = stream.read()
        if live_manifest is not None and raw != live_manifest.read_bytes():
            raise ValueError("The downloaded archive is different from the live release")
        mode, manifest = plan(raw, reuse_published_data)
        if mode in {"full", "unchanged"}:
            return mode
        paths = set()
        for item in package.getmembers():
            relative = PurePosixPath(item.name)
            if relative.is_absolute() or ".." in relative.parts or "\\" in item.name or relative in paths:
                raise ValueError(f"Invalid Pages archive entry: {item.name}")
            if not (item.isdir() or item.isfile()):
                raise ValueError(f"Unexpected Pages archive entry: {item.name}")
            paths.add(relative)
        snapshot.mkdir(parents=True)
        package.extractall(snapshot, filter="data")
    if file_hashes(snapshot) != manifest["files"]:
        raise ValueError("Published files do not match the Pages manifest")
    if "replay" in mode and (PACKED_REPLAY not in manifest["files"] or REPLAY in manifest["files"]):
        return "full"
    quote_index((snapshot / STOCK_INDEX).read_bytes())
    credit_snapshot((snapshot / CREDIT).read_bytes())
    return mode


def check_credit_update(published_content, new_content):
    published, previous_dates = credit_snapshot(published_content)
    credit, dates = credit_snapshot(new_content)
    if not previous_dates <= dates or timestamp(credit["generated_at"]) < timestamp(published["generated_at"]):
        raise ValueError("The credit change would remove previously published reports or roll back the snapshot")
    previous_rows = {row["date"]: row for row in published["history"]}
    revised = sum(row["date"] in previous_rows and previous_rows[row["date"]] != row for row in credit["history"])
    print(f"Verified {len(dates)} credit reports through {credit['latest_date']}: {len(dates - previous_dates)} added, {revised} revised")


def patch_credit(site):
    dest = site / CREDIT
    new_content = Path(CREDIT).read_bytes()
    if new_content != Path(PUBLIC_CREDIT).read_bytes():
        raise ValueError("The committed public credit snapshot differs from its source")
    check_credit_update(dest.read_bytes(), new_content)
    dest.write_bytes(new_content)


def replay_snapshot(raw):
    snapshot = read_object(raw, REPLAY)
    timestamp(snapshot.get("fetched_at"))
    markets = snapshot.get("markets")
    if snapshot.get("schema_version") != 1 or not isinstance(markets, list) or len(markets) != 2:
        raise ValueError("Invalid replay schema or market count")
    for market, identity in zip(markets, (("^KS11", "KRW"), ("GC=F", "USD"))):
        if (market["ticker"], market["currency"]) != identity or not market["name"] or not market["source"]:
            raise ValueError("Unexpected replay market")
        if not isinstance(market["bars"], list) or not market["bars"]:
            raise ValueError("Missing replay history")
        previous = ""
        for bar in market["bars"]:
            day = bar["date"]
            if date.fromisoformat(day).isoformat() != day or day <= previous:
                raise ValueError("Invalid replay date order")
            previous = day
            prices = [bar[key] for key in ("open", "high", "low", "close", "adjusted_close")]
            opening, high, low, close, _ = prices
            volume = bar["volume"]
            if (any(type(v) not in (int, float) or not math.isfinite(v) or v <= 0 for v in prices)
                    or low > min(opening, close) or high < max(opening, close)
                    or volume is not None and (type(volume) not in (int, float) or not math.isfinite(volume) or volume < 0)):
                raise ValueError(f"Invalid replay prices or volume on {day}")
    return snapshot


def patch_replay(site):
    dest = site / PACKED_REPLAY
    raw = Path(REPLAY).read_bytes()
    if raw != Path(PUBLIC_REPLAY).read_bytes():
        raise ValueError("The public replay differs from its source")
    old = replay_snapshot(gzip.decompress(dest.read_bytes()))
    new = replay_snapshot(raw)
    if timestamp(new["fetched_at"]) < timestamp(old["fetched_at"]):
        raise ValueError("Replay timestamp rollback")
    for before, after in zip(old["markets"], new["markets"]):
        # Only the source query URL and newly appended sessions may change.
        fixed = set(before).union(after) - {"bars", "source_url"}
        if (any(before.get(k) != after.get(k) for k in fixed)
                or after["bars"][:len(before["bars"])] != before["bars"]):
            raise ValueError("Incremental replay would change published history")
    packed = gzip.compress(raw, compresslevel=9, mtime=0)
    if gzip.decompress(packed) != raw:
        raise ValueError("Replay compression mismatch")
    dest.write_bytes(packed)


def stamp(site, reused_data_from=None, credit_updated=False, replay_updated=False):
    quote_index((site / STOCK_INDEX).read_bytes())
    credit_snapshot((site / CREDIT).read_bytes())
    source_commit = git("rev-parse", "HEAD").decode().strip()
    prior = read_object(reused_data_from.read_bytes(), MANIFEST) if reused_data_from else {}
    previous_source = prior.get("source_commit", source_commit)
    sizes = {}
    manifest = {
        "schema_version": 1,
        "source_commit": source_commit,
        "data_source_commit": prior.get("data_source_commit", previous_source),
        "credit_source_commit": source_commit if credit_updated else prior.get("credit_source_commit", previous_source),
        "replay_source_commit": source_commit if replay_updated else prior.get("replay_source_commit", previous_source),
        "files": file_hashes(site, sizes),
    }
    (site / MANIFEST).write_text(json.dumps(manifest, sort_keys=True, separators=(",", ":")) + "\n", encoding="utf-8")
    sizes[MANIFEST] = (site / MANIFEST).stat().st_size
    groups = {}
    for name, size in sizes.items():
        group = "/".join(name.split("/")[:2]) if name.startswith("data/") else name.split("/")[0]
        count, total = groups.get(group, (0, 0))
        groups[group] = count + 1, total + size
    summary = ["### Pages storage (including manifest)", "", "| Path | Files | Bytes |", "|---|---:|---:|"]
    summary.extend(f"| {name} | {count} | {size} |" for name, (count, size) in sorted(groups.items()))
    summary.append(f"| **Total** | {len(sizes)} | {sum(sizes.values())} |")
    if output := os.getenv("GITHUB_STEP_SUMMARY"):
        with open(output, "a", encoding="utf-8") as stream:
            print(*summary, sep="\n", file=stream)
    print(summary[-1])


def read_published(base, path):
    request = Request(f"{urljoin(base, quote(path))}?check={time_ns()}", headers={"Cache-Control": "no-cache"})
    with urlopen(request, timeout=20) as response:
        return response.read()


def check_live_manifest(base, expected_manifest):
    raw_manifest = read_published(base, MANIFEST)
    if hashlib.sha256(raw_manifest).hexdigest() != expected_manifest:
        raise ValueError("The published Pages release has changed")
    return read_object(raw_manifest, MANIFEST)


def verify_live(base, expected_manifest):
    manifest = check_live_manifest(base, expected_manifest)
    paths = ["index.html", "404.html", STOCK_INDEX, CREDIT, PACKED_REPLAY]
    # Include one dated report per archived year and a compacted stock curve.
    reports = {}
    for name in sorted(manifest["files"]):
        match = re.fullmatch(r"data/new-highs/korea/(\d{4})-\d{2}-\d{2}\.json(?:\.gz)?", name)
        if match and int(match[1]) in HISTORY_YEARS:
            reports.setdefault(match[1], name)
    required = {str(year) for year in HISTORY_YEARS}
    if not required.issubset(reports):
        raise ValueError(f"Missing history samples: {sorted(required - reports.keys())}")
    paths.extend(reports.values())
    price = "data/stock-history/005930.KS.delta-v2.json.gz"
    paths.append(price if price in manifest["files"] else price.replace("v2", "v1"))
    if "data/versions/korea.json" in manifest["files"]:
        paths.extend(["data/versions/korea.json", "data/new-highs/korea.json.gz",
                      "data/turnover/korea.json.gz", "data/investors/calendar.json.gz"])
    for path in paths:
        raw = read_published(base, path)
        if hashlib.sha256(raw).hexdigest() != manifest["files"][path]:
            raise ValueError(f"The live Pages file differs from its verified artifact: {path}")
        if path == CREDIT:
            credit_snapshot(raw)
        if path == PACKED_REPLAY:
            replay_snapshot(gzip.decompress(raw))
    print(f"Verified {len(paths)} production files from {manifest['source_commit']}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    restore = commands.add_parser("prepare")
    restore.add_argument("archive", type=Path)
    restore.add_argument("snapshot", type=Path)
    restore.add_argument("--live-manifest", type=Path)
    restore.add_argument("--reuse-published-data", action="store_true")
    live = commands.add_parser("plan-live")
    live.add_argument("base")
    live.add_argument("live_manifest", type=Path)
    live.add_argument("--reuse-published-data", action="store_true")
    commands.add_parser("patch-credit").add_argument("site", type=Path)
    commands.add_parser("patch-replay").add_argument("site", type=Path)
    stamp_command = commands.add_parser("stamp")
    stamp_command.add_argument("site", type=Path)
    stamp_command.add_argument("--reused-data-from", type=Path)
    stamp_command.add_argument("--credit-updated", action="store_true")
    stamp_command.add_argument("--replay-updated", action="store_true")
    commands.add_parser("source-fingerprint").add_argument("--reused-data", action="store_true")
    for name in ("check-live-manifest", "verify-live"):
        verify = commands.add_parser(name)
        verify.add_argument("base")
        verify.add_argument("manifest_hash")
    args = parser.parse_args()
    match args.command:
        case "prepare":
            print(prepare(args.archive, args.snapshot, args.live_manifest, args.reuse_published_data))
        case "plan-live":
            raw = read_published(args.base, MANIFEST)
            mode, _ = plan(raw, args.reuse_published_data)
            args.live_manifest.write_bytes(raw)
            print(mode)
        case "patch-credit":
            patch_credit(args.site)
        case "patch-replay":
            patch_replay(args.site)
        case "stamp":
            stamp(args.site, args.reused_data_from, args.credit_updated, args.replay_updated)
        case "source-fingerprint":
            print(source_fingerprint(args.reused_data))
        case "check-live-manifest":
            check_live_manifest(args.base, args.manifest_hash)
        case "verify-live":
            verify_live(args.base, args.manifest_hash)


if __name__ == "__main__":
    try:
        main()
    except (KeyError, OSError, ValueError, tarfile.TarError, subprocess.CalledProcessError) as error:
        raise SystemExit(f"Pages: {error}") from error
