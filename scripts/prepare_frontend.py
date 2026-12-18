"""Publish independent frontend datasets in two bounded subprocess chains."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess
import sys
from threading import Event
from time import perf_counter

ROOT = Path(__file__).resolve().parents[1]

# The sector returns reader consumes the freshly published ISO price curves.
CHARTS = (
    (sys.executable, "scripts/stock_chart_history.py", "publish", "--for-build"),
    ("node", "scripts/refresh_sectors.mjs", "publish"),
)
REPORTS = (
    (sys.executable, "scripts/generate_new_high_data.py"),
    (sys.executable, "scripts/generate_turnover_data.py"),
    (sys.executable, "scripts/rebound_data.py", "publish"),
    (sys.executable, "scripts/generate_calendar_stock_data.py"),
    (sys.executable, "scripts/stock_information.py", "publish"),
    (sys.executable, "scripts/generate_semiconductor_data.py", "publish"),
    ("node", "scripts/refresh_investors.mjs", "publish"),
)


def prepare():
    failed = Event()

    def publish(commands):
        for command in commands:
            if failed.is_set():
                return
            start = perf_counter()
            try:
                subprocess.run(command, cwd=ROOT, check=True)
            except (OSError, subprocess.CalledProcessError):
                failed.set()
                raise
            print(f"Prepared {command[1]} in {perf_counter() - start:.2f}s", flush=True)

    # Let an in-flight writer finish on failure. Never start Vite on partial data.
    with ThreadPoolExecutor(max_workers=2) as pool:
        jobs = [pool.submit(publish, commands) for commands in (CHARTS, REPORTS)]
        for job in jobs:
            job.result()


if __name__ == "__main__":
    prepare()
