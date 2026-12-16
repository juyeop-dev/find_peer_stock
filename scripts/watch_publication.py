"""Watch one Pages run. Save a compact report and print only transitions."""
import argparse
import json
import os
from pathlib import Path
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen


REPO = "juyeop-dev/find_peer_stock"
PUBLISH = "Deploy to GitHub Pages"
LIVE = "Verify the published files"


def summarize(run, jobs):
    steps = [step for job in jobs for step in job.get("steps", [])]
    active = [s["name"] for s in steps if s["status"] == "in_progress"]
    failed = [s["name"] for s in steps if s["conclusion"] in ("failure", "timed_out", "cancelled")]
    outcomes = {s["name"]: s["conclusion"] for s in steps}
    published = outcomes.get(PUBLISH) == "success"
    live = outcomes.get(LIVE) == "success"
    status = run["status"]
    if status == "completed":
        if run["conclusion"] != "success":
            status = run["conclusion"]
        elif published and live:
            status = "verified"
        elif published:
            status = "published-unverified"
        else:
            status = "not-published"
    return {"run": run["id"], "attempt": run["run_attempt"], "commit": run["head_sha"],
            "url": run["html_url"], "status": status, "active": active, "failed": failed,
            "pages": outcomes.get(PUBLISH), "live": outcomes.get(LIVE),
            "jobs": [{k: j.get(k) for k in ("name", "status", "conclusion", "started_at", "completed_at", "html_url")}
                     for j in jobs]}


def read(url):
    headers = {"User-Agent": "stock-publication-monitor", "Accept": "application/vnd.github+json"}
    token = os.getenv("GH_TOKEN") or os.getenv("GITHUB_TOKEN")
    if token:
        headers["Authorization"] = "Bearer " + token
    with urlopen(Request(url, headers=headers), timeout=35) as response:
        return json.load(response)


def watch(run_id, output):
    url = f"https://api.github.com/repos/{REPO}/actions/runs/{run_id}"
    previous = None
    failures = 0
    while True:
        try:
            run = read(url)
            jobs = read(url + "/jobs?filter=latest&per_page=100")["jobs"]
            if run["id"] != run_id or any(j["run_id"] != run_id for j in jobs):
                raise ValueError("Mismatched run")
            report = summarize(run, jobs)
            failures = 0
            signature = (report["status"], report["active"], report["failed"],
                         [j["status"] for j in jobs])
            if signature != previous:
                output.parent.mkdir(parents=True, exist_ok=True)
                temp = output.with_suffix(".tmp")
                temp.write_text(json.dumps(report, indent=2), encoding="utf8")
                temp.replace(output)
                print(time.strftime("%H:%M:%S"), run_id, report["status"],
                      *report["active"], *report["failed"], flush=True)
                previous = signature
            if run["status"] == "completed":
                return 0 if report["status"] == "verified" else 2
            long_step = any("Build" in name or "Compare published" in name for name in report["active"])
            delay = 180 if long_step else 90
        except (OSError, ValueError, KeyError) as error:
            failures += 1
            if failures >= 5 or isinstance(error, HTTPError) and error.code in (401, 404):
                raise
            if failures == 1:
                print(f"Monitor retry after {type(error).__name__}", flush=True)
            delay = min(600, 90 * 2 ** (failures - 1))
            if isinstance(error, HTTPError) and error.code in (403, 429):
                delay = max(delay, int(error.headers.get("x-ratelimit-reset", 0)) - int(time.time()) + 5)
        time.sleep(delay)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=int)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    raise SystemExit(watch(args.run, args.output or Path(f".audit/run-{args.run}.json")))
