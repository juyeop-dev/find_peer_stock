"""Compatibility entry point for the 2014 replay archive."""
from backfill_chart_replay import backfill


def main():
    backfill(2014, include_latest=True)


if __name__ == "__main__":
    main()
