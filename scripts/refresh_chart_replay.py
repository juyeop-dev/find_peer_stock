"""Collect real index/futures OHLC for the local replay workspace.

Run directly to rebuild, --update to append closed sessions independently,
or --publish to copy the retained snapshot without network.
Gold is Yahoo's GC=F continuous futures series, not spot gold or a fixed contract.
"""
from __future__ import annotations

import argparse
import json
import math
import shutil
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
SNAPSHOT = ROOT / "data/chart-replay/markets.json"
PUBLIC = ROOT / "frontend/public/data/chart-replay/markets.json"
START = "2004-01-01"
FIRST_KOSPI_SESSION = "2004-01-02"
GOLD_REFRESH_START = "2012-01-01"
KOREA = json.loads((ROOT / "automation/refresh-scheduler/src/close-times.json").read_text(encoding="utf-8"))["korea"]
KOSPI_STATUS_URL = "https://polling.finance.naver.com/api/realtime/domestic/index/KOSPI"
SYMBOLS = [("^KS11", "코스피", KOREA["zone"]), ("GC=F", "금 선물 (연속)", "America/New_York")]


def completed_through(ticker: str, local: datetime):
    # COMEX GC pauses at 17:00 New York time, including during DST.
    cutoff = tuple(map(int, KOREA["after"].split(":"))) if ticker == "^KS11" else (17, 20)
    day = local.date()
    if (local.hour, local.minute) < cutoff:
        day -= timedelta(days=1)
    while day.weekday() >= 5:
        day -= timedelta(days=1)
    return day


def confirmed_kospi_bar(bar: dict) -> bool:
    """Check the index itself, independently of provisional investor flows."""
    request = urllib.request.Request(KOSPI_STATUS_URL, headers={"User-Agent": "Mozilla/5.0 StockPeer"})
    with urllib.request.urlopen(request, timeout=15) as response:
        quote = json.load(response)["datas"][0]
    if quote["itemCode"] != "KOSPI" or quote["marketStatus"] != "CLOSE":
        return False
    traded = datetime.fromisoformat(quote["localTradedAt"])
    if traded.tzinfo is None or traded.astimezone(ZoneInfo(KOREA["zone"])).date().isoformat() != bar["date"]:
        return False
    if any(not math.isclose(bar[key], float(quote[key + "PriceRaw"]), abs_tol=.005)
           for key in ("open", "high", "low", "close")):
        raise ValueError("Today's KOSPI bar differs from the closed index")
    return True


def collect_kospi(now: datetime | None = None, *, include_prefix: bool = True) -> dict:
    # Yahoo omits some observed KOSPI sessions (including 2022-01-03).
    # Use one continuous Naver index history rather than splicing providers.
    url = "https://fchart.stock.naver.com/sise.nhn?symbol=KOSPI&timeframe=day&count=3500&requestType=0"
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 StockPeer"})
    with urllib.request.urlopen(request, timeout=45) as response:
        root = ET.fromstring(response.read().decode("euc-kr"))
    chart = root.find("chartdata")
    if chart is None or chart.get("symbol") != "KOSPI":
        raise ValueError("Naver index identity mismatch")
    bars = []
    local = (now or datetime.now(timezone.utc)).astimezone(ZoneInfo(KOREA["zone"]))
    through = completed_through("^KS11", local).isoformat()
    today = local.date().isoformat()
    for item in chart.iter("item"):
        day, opening, high, low, close, volume = item.attrib["data"].split("|")
        day = datetime.strptime(day, "%Y%m%d").strftime("%Y-%m-%d")
        if day < START or day > through:
            continue
        opening, high, low, close, volume = map(float, (opening, high, low, close, volume))
        if not all(math.isfinite(v) and v > 0 for v in (opening, high, low, close)) or low > min(opening, close) or high < max(opening, close) or not math.isfinite(volume) or volume < 0:
            raise ValueError("Invalid Naver index OHLC/volume")
        bar = {"date": day, "open": opening, "high": high, "low": low, "close": close, "adjusted_close": close, "volume": volume}
        if day == today and not confirmed_kospi_bar(bar):
            continue
        bars.append(bar)
    if len(bars) < 250 or len({b["date"] for b in bars}) != len(bars):
        raise ValueError("Insufficient or duplicate Naver index sessions")
    # Naver's XML endpoint silently caps index rows at about 3,000 even when
    # count is larger. Extend only with verified same-provider index pages.
    if include_prefix and bars[0]["date"] > FIRST_KOSPI_SESSION:
        archived = json.loads((ROOT / "data/investors/index.json").read_bytes())
        indices = {row['date']: market['index'] for row in archived['history'] if row['date'] < today
                   for market in row['markets'] if market['market'] == 'KOSPI'}
        overlap = [bar for bar in bars if bar['date'] in indices]
        if len(overlap) < 3 or any(not math.isclose(bar[key], indices[bar['date']][key], rel_tol=1e-10, abs_tol=.005)
                                  for bar in overlap for key in ['open', 'high', 'low', 'close']):
            raise ValueError('Naver index page and XML OHLC bases differ')
        prefix = []
        for day, row in sorted(indices.items()):
            if not START <= day < bars[0]['date']:
                continue
            # A close without an observed trading range cannot form a candle.
            if all(row.get(key) is None for key in ("open", "high", "low")) and row.get("close", 0) > 0:
                continue
            if row['date'] != day or not all(type(row.get(key)) in [int, float] and math.isfinite(row[key]) and row[key] > 0 for key in ['open', 'high', 'low', 'close']):
                raise ValueError('Historical Naver index OHLC is incomplete')
            if row['low'] > min(row['open'], row['close']) or row['high'] < max(row['open'], row['close']):
                raise ValueError('Historical Naver index OHLC bounds differ')
            prefix.append({key: row[key] for key in ['date', 'open', 'high', 'low', 'close']} |
                          {'adjusted_close': row['close'], 'volume': None})
        if not prefix or prefix[0]['date'] != FIRST_KOSPI_SESSION:
            raise ValueError(f'The capped XML response requires the verified {START[:4]} index prefix')
        bars = prefix + bars
    return {"ticker": "^KS11", "name": "코스피", "currency": "KRW", "source": "Naver Finance · KOSPI (^KS11)", "source_url": url,
            "historical_index_source": "https://m.stock.naver.com/api/index/KOSPI/price?pageSize=60",
            "historical_volume_note": "The older validated index page supplies OHLC; unavailable volume remains null.", "bars": bars}


def collect(ticker: str, name: str, zone: str, now: datetime | None = None) -> dict:
    start = datetime.fromisoformat(f"{GOLD_REFRESH_START}T00:00:00+00:00")
    query = urllib.parse.urlencode({"period1": int(start.timestamp()), "period2": int(datetime.now(timezone.utc).timestamp()), "interval": "1d"})
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(ticker, safe='')}?{query}"
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 StockPeer", "Accept": "application/json"})
    with urllib.request.urlopen(request, timeout=45) as response:
        payload = json.load(response)
    return parse_yahoo_replay(payload, ticker, name, zone, url, now)


def retain_gold_prefix(latest: dict) -> dict:
    if not SNAPSHOT.exists():
        return latest
    snapshot = json.loads(SNAPSHOT.read_bytes())
    previous = next((row for row in snapshot["markets"] if row["ticker"] == latest["ticker"]), None)
    if previous is None:
        return latest
    first_new_day = latest["bars"][0]["date"]
    prefix = [row for row in previous["bars"] if row["date"] < first_new_day]
    if not prefix:
        return latest
    old_bars = {row["date"]: row for row in previous["bars"]}
    overlap = [row for row in latest["bars"] if row["date"] in old_bars][:20]
    fields = ("open", "high", "low", "close", "adjusted_close")
    if previous["currency"] != latest["currency"] or len(overlap) < 3 or any(
        not math.isclose(row[key], old_bars[row["date"]][key], rel_tol=1e-5, abs_tol=.005)
        for row in overlap for key in fields
    ):
        raise ValueError("Previously verified gold history and Yahoo refresh use different price bases")
    return {**latest, "bars": prefix + latest["bars"]}


def parse_yahoo_replay(payload: dict, ticker: str, name: str, zone: str, url: str, now: datetime | None = None) -> dict:
    if payload["chart"].get("error"):
        raise ValueError(payload["chart"]["error"])
    result = payload["chart"]["result"][0]
    if result["meta"]["symbol"].upper() != ticker.upper():
        raise ValueError("Provider symbol mismatch")
    quote = result["indicators"]["quote"][0]
    adjusted = result["indicators"].get("adjclose", [{}])[0].get("adjclose", [])
    bars = []
    tz = ZoneInfo(zone)
    local = (now or datetime.now(timezone.utc)).astimezone(tz)
    through = completed_through(ticker, local)
    for i, timestamp in enumerate(result["timestamp"]):
        stamp = datetime.fromtimestamp(timestamp, tz)
        # A live quote after the 18:00 restart belongs to the next session.
        if stamp.date() > through or (stamp.date() == local.date() and stamp.hour >= 18):
            continue
        values = [quote[key][i] for key in ("open", "high", "low", "close")]
        if any(not isinstance(v, (int, float)) or not math.isfinite(v) or v <= 0 for v in values):
            continue
        opening, high, low, close = values
        if low > min(opening, close) or high < max(opening, close):
            raise ValueError("Invalid provider OHLC")
        day = stamp.date().isoformat()
        adj = adjusted[i] if i < len(adjusted) else close
        volume = quote.get("volume", [None] * len(result["timestamp"]))[i]
        bars.append({"date": day, "open": opening, "high": high, "low": low, "close": close,
                     "adjusted_close": adj if isinstance(adj, (int, float)) and math.isfinite(adj) and adj > 0 else close,
                     "volume": volume if isinstance(volume, (int, float)) and math.isfinite(volume) and volume >= 0 else None})
    if len(bars) < 250 or len({b["date"] for b in bars}) != len(bars):
        raise ValueError("Insufficient or duplicate provider sessions")
    return {"ticker": ticker, "name": name, "currency": result["meta"]["currency"],
            "source": "Yahoo Finance · " + ticker, "source_url": url, "bars": bars}


class ReplayRevision(ValueError):
    """A single recent price change needs a second provider read."""


def same_prices(a: dict, b: dict) -> bool:
    return all(math.isclose(a[key], b[key], rel_tol=1e-5, abs_tol=.005)
               for key in ("open", "high", "low", "close", "adjusted_close"))


def confirmed_revision(previous, latest, overlap, offset, confirmation):
    # offset counts backwards from the last stored session (-1, -2 or -3).
    # Require three matching sessions immediately before the one changed.
    stored = previous["bars"]
    anchors = stored[offset - 3:offset]
    candidates = overlap[offset - 3:offset]
    if (len(anchors) != 3 or len(candidates) != 3 or any(
            a["date"] != b["date"] or not same_prices(a, b) for a, b in zip(anchors, candidates))):
        raise ValueError("Unverified replay price boundary")
    revised = overlap[offset].copy()
    prices = [revised[k] for k in ("open", "high", "low", "close", "adjusted_close")]
    volume = revised.get("volume")
    if (not all(math.isfinite(v) and v > 0 for v in prices)
            or revised["low"] > min(revised["open"], revised["close"])
            or revised["high"] < max(revised["open"], revised["close"])
            or (volume is not None and (not math.isfinite(volume) or volume < 0))):
        raise ValueError("Invalid revised OHLC or volume")
    if confirmation is None:
        raise ReplayRevision("Replay price changed at history boundary")
    # Compare the entire suffix, including every session to append.
    suffix = latest["bars"][len(overlap) + offset - 3:]
    if (any(latest[key] != confirmation[key] for key in ("ticker", "currency"))
            or confirmation["bars"][-len(suffix):] != suffix):
        raise ValueError("Second replay read did not confirm correction")
    if volume is None:
        revised["volume"] = stored[offset].get("volume")
    return revised


def append_sessions(previous: dict, latest: dict, *, confirmation: dict | None = None) -> bool:
    """Keep backfilled history, including volumes no longer in the XML window."""
    if any(previous[key] != latest[key] for key in ("ticker", "currency")):
        raise ValueError("Replay market identity mismatch")
    bars = latest["bars"]
    if any(a["date"] >= b["date"] for a, b in zip(bars, bars[1:])):
        raise ValueError("Replay sessions out of order")
    last = previous["bars"][-1]["date"]
    if bars[-1]["date"] < last:
        return False
    tail = previous["bars"][-3:]
    overlap = [bar for bar in bars if bar["date"] <= last]
    if len(tail) != 3 or [row["date"] for row in overlap[-3:]] != [row["date"] for row in tail]:
        raise ValueError("Replay date mismatch at history boundary")
    revisions = [i for i in range(-3, 0) if not same_prices(tail[i], overlap[i])]
    if len(revisions) > 1:
        raise ValueError("Multiple replay price revisions need review")
    source_url = latest["source_url"]
    if revisions:
        offset = revisions[0]
        revised = confirmed_revision(previous, latest, overlap, offset, confirmation)
        previous["bars"][offset] = revised
        print(f"Verified replay correction for {previous['ticker']} on {revised['date']}")
    elif bars[-1]["date"] == last:
        return False
    previous["source_url"] = source_url
    previous["bars"].extend(bars[len(overlap):])
    return True


def refresh_market(market, ticker, name, zone, now):
    def read_market():
        if ticker == "^KS11":
            return collect_kospi(now, include_prefix=False)
        return collect(ticker, name, zone, now)

    latest = read_market()
    try:
        return append_sessions(market, latest)
    except ReplayRevision:
        return append_sessions(market, latest, confirmation=read_market())


def update_snapshot(snapshot: dict, now: datetime) -> bool:
    changed = False
    failed = set(snapshot.get("refresh_failed", []))
    markets = {market["ticker"]: market for market in snapshot["markets"]}
    for ticker, name, zone in SYMBOLS:
        market = markets[ticker]
        through = completed_through(ticker, now.astimezone(ZoneInfo(zone)))
        if market["bars"][-1]["date"] >= through.isoformat():
            continue
        try:
            changed |= refresh_market(market, ticker, name, zone, now)
            failed.discard(ticker)
        except (OSError, ValueError, KeyError, IndexError, TypeError, ET.ParseError) as error:
            failed.add(ticker)
            print(f"::warning::Keeping previous replay history for {ticker}: {error}")
    # Publish transitions once. Repeated outages should not churn timestamps.
    if failed != set(snapshot.get("refresh_failed", [])):
        changed = True
        snapshot["refresh_failed"] = sorted(failed)
    if changed:
        snapshot["fetched_at"] = now.isoformat()
    return changed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--publish", action="store_true")
    mode.add_argument("--update", action="store_true")
    args = parser.parse_args()
    if args.update:
        snapshot = json.loads(SNAPSHOT.read_bytes())
        changed = update_snapshot(snapshot, datetime.now(timezone.utc))
    elif not args.publish:
        markets = [collect_kospi(), retain_gold_prefix(collect(*SYMBOLS[1]))]
        snapshot = {"schema_version": 1, "fetched_at": datetime.now(timezone.utc).isoformat(), "markets": markets}
        changed = True
    else:
        changed = False
    if changed:
        SNAPSHOT.parent.mkdir(parents=True, exist_ok=True)
        temporary = SNAPSHOT.with_suffix(".tmp")
        temporary.write_text(json.dumps(snapshot, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n", encoding="utf-8")
        temporary.replace(SNAPSHOT)
    PUBLIC.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(SNAPSHOT, PUBLIC)
    snapshot = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    print(json.dumps({"markets": [{"ticker": row["ticker"], "bars": len(row["bars"]), "from": row["bars"][0]["date"], "to": row["bars"][-1]["date"]} for row in snapshot["markets"]]}))


if __name__ == "__main__":
    main()
