"""Extend replay curves from originals while retaining every pre-update curve."""
from datetime import datetime, timezone
import argparse
import json
import shutil

import refresh_chart_replay as replay
from stock_chart_history import write_json


def backfill(year: int, *, include_latest: bool = False):
    backup = replay.ROOT / f'data/tmp_{year}/baseline/chart-replay/markets.json'
    backup.parent.mkdir(parents=True, exist_ok=True)
    if not backup.exists():
        shutil.copy2(replay.SNAPSHOT, backup)
    previous = json.loads(replay.SNAPSHOT.read_bytes())
    originals = [replay.collect_kospi(), replay.collect(*replay.SYMBOLS[1])]
    histories = []
    for fresh in originals:
        old = next(row for row in previous['markets'] if row['ticker'] == fresh['ticker'])
        stored = {bar['date']: bar for bar in old['bars']}
        overlap = [bar for bar in fresh['bars'] if bar['date'] in stored]
        if len(overlap) >= 3 and fresh['currency'] == old['currency'] and all(stored[bar['date']] == bar for bar in overlap):
            prefix = [bar for bar in fresh['bars'] if bar['date'] < old['bars'][0]['date']]
            merged = {**old, 'bars': prefix + old['bars']}
            if include_latest:
                merged.update({key: value for key, value in fresh.items() if key != 'bars'})
                merged['bars'].extend(bar for bar in fresh['bars'] if bar['date'] > old['bars'][-1]['date'])
            histories.append(merged)
        else:
            histories.append({**fresh, 'prior_snapshots': [*old.get('prior_snapshots', []), old]})
    result = {**previous, 'fetched_at': datetime.now(timezone.utc).isoformat(), 'markets': histories}
    write_json(replay.SNAPSHOT, result)
    write_json(replay.PUBLIC, result)
    print({row['ticker']: {'first': row['bars'][0]['date'], 'observations': len(row['bars'])} for row in histories})


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("year", type=int, help="Archive year used for the baseline backup directory")
    parser.add_argument("--include-latest", action="store_true", help="Also append later sessions on matching bases")
    args = parser.parse_args()
    backfill(args.year, include_latest=args.include_latest)
