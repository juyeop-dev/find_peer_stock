from __future__ import annotations

import argparse
import json
import math
import shutil
import sys
from dataclasses import dataclass
from datetime import datetime, time, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from generate_new_high_data import SOURCE_DIR as NEW_HIGH_SOURCE_DIR, generate_new_high_data
from generate_turnover_data import SOURCE_DIR as TURNOVER_SOURCE_DIR, generate_turnover_data


PROJECT_ROOT = Path(__file__).resolve().parents[1]
SEED_DIR = PROJECT_ROOT / "data" / "seed" / "peer_alerts"
GENERATED_DIR = PROJECT_ROOT / "data" / "generated"
FRONTEND_DATA_DIR = PROJECT_ROOT / "frontend" / "public" / "data"
COMPANY_INFO_DIR = PROJECT_ROOT.parent / "company_info" / "company_by_country"
KST = ZoneInfo("Asia/Seoul")
POST_CLOSE_FETCH_GRACE_MINUTES = 60
MARKET_SCHEDULES = {
    "한국": {
        "market": "KRX",
        "timezone": "Asia/Seoul",
        "sessions": ((time(9, 0), time(15, 30)),),
    },
    "일본": {
        "market": "TSE",
        "timezone": "Asia/Tokyo",
        "sessions": ((time(9, 0), time(11, 30)), (time(12, 30), time(15, 30))),
    },
    "대만": {
        "market": "TWSE",
        "timezone": "Asia/Taipei",
        "sessions": ((time(9, 0), time(13, 30)),),
    },
    "홍콩": {
        "market": "HKEX",
        "timezone": "Asia/Hong_Kong",
        "sessions": ((time(9, 30), time(12, 0)), (time(13, 0), time(16, 0))),
    },
    "중국": {
        "market": "SSE/SZSE",
        "timezone": "Asia/Shanghai",
        "sessions": ((time(9, 30), time(11, 30)), (time(13, 0), time(15, 0))),
    },
    "미국": {
        "market": "NYSE/Nasdaq",
        "timezone": "America/New_York",
        "sessions": ((time(9, 30), time(16, 0)),),
    },
}

QUOTE_SOURCE_DIR = PROJECT_ROOT / "scripts" / "quote_sources"
sys.path.insert(0, str(QUOTE_SOURCE_DIR))

try:
    from korea_quote import fetch_korean_quote, is_korean_ticker
    from market_cap import MarketCap, fetch_market_caps
    from taiwan_quote import fetch_taiwan_quote, is_taiwan_ticker
    from yahoo_chart import MarketDataError, Quote, fetch_latest_quote
except ImportError as exc:  # pragma: no cover - handled at runtime for friendly CLI errors
    fetch_korean_quote = None
    is_korean_ticker = None
    fetch_market_caps = None
    fetch_taiwan_quote = None
    is_taiwan_ticker = None
    fetch_latest_quote = None

    class MarketDataError(RuntimeError):
        pass

    class Quote:  # type: ignore[no-redef]
        pass

    class MarketCap:  # type: ignore[no-redef]
        pass

    QUOTE_IMPORT_ERROR: Exception | None = exc
else:
    QUOTE_IMPORT_ERROR = None


@dataclass(frozen=True)
class MarketState:
    country: str
    market: str
    timezone: str
    is_open: bool
    is_pre_open: bool
    should_fetch: bool
    local_time: datetime
    reason: str
    session_label: str


@dataclass(frozen=True)
class QuoteFetchResult:
    quote: Quote
    source: str


def main() -> None:
    args = parse_args()
    generated_at = parse_now(args.now) if args.now else datetime.now(tz=KST)
    seed_configs = load_seed_configs(args.seed_dir)
    company_info = load_company_info(args.company_info_dir)
    catalog = build_catalog(seed_configs, company_info=company_info)
    previous_quotes = load_previous_quotes(args.output_dir)

    quotes = {}
    for ticker in sorted(catalog["companies"]):
        quotes[ticker] = build_quote_snapshot(
            ticker,
            generated_at=generated_at,
            no_fetch=args.no_fetch,
            previous_quote=previous_quotes.get(ticker),
        )

    fetched = sum(quote["refresh_status"] == "fetched" for quote in quotes.values())
    retained = sum(quote["status"] == "stale" for quote in quotes.values())
    errors = sum(quote["status"] == "error" for quote in quotes.values())
    print(f"Quotes: {fetched} fetched, {retained} retained after failure, {errors} unavailable; {len(quotes)} total.")
    if not args.no_fetch and fetched == 0:
        for ticker, quote in quotes.items():
            print(f"{ticker}: {quote.get('error')}", file=sys.stderr)
        raise SystemExit("No quotes fetched successfully; existing published files were preserved.")

    new_high_source_symbols = load_new_high_market_cap_symbols(args.new_high_source_dir)
    market_cap_tickers = set(catalog["companies"]) | set(new_high_source_symbols)
    market_caps = {}
    if not args.no_fetch and fetch_market_caps is not None:
        market_caps = fetch_market_caps(
            market_cap_tickers,
            source_symbols=new_high_source_symbols,
        )
    apply_market_caps(
        quotes,
        market_caps,
        previous_quotes=previous_quotes,
        fetched_at=generated_at,
    )
    current_caps = sum(quote.get("market_cap_status") == "ok" for quote in quotes.values())
    retained_caps = sum(quote.get("market_cap_status") == "stale" for quote in quotes.values())
    print(f"Market caps: {current_caps} fetched, {retained_caps} retained; {len(quotes)} total.")

    write_static_data(catalog, quotes, generated_at=generated_at, output_dir=args.output_dir)
    generate_new_high_data(
        args.new_high_source_dir,
        args.output_dir,
        frontend_data_dir=None,
        market_caps=market_caps,
        market_cap_fetched_at=generated_at.isoformat(),
    )
    generate_turnover_data(getattr(args, "turnover_source_dir", TURNOVER_SOURCE_DIR),
                           args.output_dir, frontend_data_dir=None)

    if args.copy_to_frontend:
        sync_frontend_data(args.output_dir, args.frontend_data_dir, defer_reports=args.defer_reports)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Generate static JSON data for the stock peer site.")
    parser.add_argument("--seed-dir", type=Path, default=SEED_DIR)
    parser.add_argument("--company-info-dir", type=Path, default=COMPANY_INFO_DIR)
    parser.add_argument("--output-dir", type=Path, default=GENERATED_DIR)
    parser.add_argument("--frontend-data-dir", type=Path, default=FRONTEND_DATA_DIR)
    parser.add_argument("--new-high-source-dir", type=Path, default=NEW_HIGH_SOURCE_DIR)
    parser.add_argument("--turnover-source-dir", type=Path, default=TURNOVER_SOURCE_DIR)
    parser.add_argument("--no-fetch", action="store_true", help="Generate JSON without calling quote sources.")
    parser.add_argument("--now", help="Override current time for testing. Example: 2026-05-14T10:00:00+09:00")
    parser.add_argument(
        "--copy-to-frontend",
        action=argparse.BooleanOptionalAction,
        default=True,
        help="Copy generated data into frontend/public/data.",
    )
    parser.add_argument("--defer-reports", action="store_true",
                        help="Let the following npm prebuild publish new-high and turnover reports.")
    return parser.parse_args()


def load_seed_configs(seed_dir: Path) -> list[dict[str, Any]]:
    if not seed_dir.exists():
        raise SystemExit(f"Seed directory not found: {seed_dir}")

    configs = []
    for path in sorted(seed_dir.glob("*.json")):
        configs.append(json.loads(path.read_text(encoding="utf-8")))

    if not configs:
        raise SystemExit(f"No seed JSON files found in: {seed_dir}")

    return configs


def load_previous_quotes(output_dir: Path) -> dict[str, dict[str, Any]]:
    quotes = {}
    for path in sorted((output_dir / "stocks").glob("*.json")):
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        quote = payload.get("quote") if isinstance(payload, dict) else None
        if usable_previous_quote(quote, path.stem):
            quotes[path.stem] = quote
    return quotes


def load_new_high_market_cap_symbols(source_dir: Path) -> dict[str, str]:
    symbols = {}
    for path in sorted((source_dir / "reports").rglob("*.json")):
        try:
            payload = json.loads(path.read_text(encoding="utf-8-sig"))
        except (OSError, ValueError):
            continue
        entries = payload.get("entries") if isinstance(payload, dict) else None
        if not isinstance(entries, list):
            continue
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            ticker = entry.get("ticker")
            source_symbol = entry.get("source_symbol")
            if isinstance(ticker, str) and ticker and isinstance(source_symbol, str) and source_symbol:
                symbols[ticker] = source_symbol
    return symbols


def usable_previous_quote(quote: Any, ticker: str) -> bool:
    return (
        isinstance(quote, dict)
        and quote.get("ticker") == ticker
        and quote.get("status") in {"ok", "stale"}
        and type(quote.get("price")) in {int, float}
        and math.isfinite(quote["price"])
        and quote["price"] > 0
        and bool(quote.get("fetched_at"))
    )


def apply_market_caps(
    quotes: dict[str, dict[str, Any]],
    market_caps: dict[str, MarketCap],
    *,
    previous_quotes: dict[str, dict[str, Any]],
    fetched_at: datetime,
) -> None:
    for ticker, quote in quotes.items():
        market_cap = market_caps.get(ticker)
        previous = previous_quotes.get(ticker)
        if market_cap is not None:
            value_usd = market_cap.value_usd or estimate_market_cap_usd(market_cap, previous)
            quote.update(
                market_cap=market_cap.value,
                market_cap_currency=market_cap.currency,
                market_cap_usd=value_usd,
                market_cap_source=market_cap.source,
                market_cap_fetched_at=fetched_at.isoformat(),
                market_cap_status="ok",
            )
            continue

        if usable_previous_market_cap(previous, ticker):
            quote.update(
                market_cap=previous["market_cap"],
                market_cap_currency=previous["market_cap_currency"],
                market_cap_usd=previous.get("market_cap_usd"),
                market_cap_source=previous.get("market_cap_source") or "TradingView",
                market_cap_fetched_at=previous.get("market_cap_fetched_at"),
                market_cap_status="stale",
            )
            continue

        quote.update(
            market_cap=None,
            market_cap_currency=None,
            market_cap_usd=None,
            market_cap_source="TradingView",
            market_cap_fetched_at=None,
            market_cap_status="unavailable",
        )


def usable_previous_market_cap(quote: Any, ticker: str) -> bool:
    if not isinstance(quote, dict) or quote.get("ticker") != ticker:
        return False
    value = quote.get("market_cap")
    currency = quote.get("market_cap_currency")
    value_usd = quote.get("market_cap_usd")
    return (
        type(value) in {int, float}
        and math.isfinite(value)
        and value > 0
        and isinstance(currency, str)
        and bool(currency.strip())
        and (
            value_usd is None
            or (type(value_usd) in {int, float} and math.isfinite(value_usd) and value_usd > 0)
        )
    )


def estimate_market_cap_usd(market_cap: MarketCap, previous: Any) -> float | None:
    if not usable_previous_market_cap(previous, market_cap.ticker):
        return None
    if previous["market_cap_currency"] != market_cap.currency:
        return None
    previous_value = previous["market_cap"]
    previous_usd = previous.get("market_cap_usd")
    if type(previous_usd) not in {int, float} or not math.isfinite(previous_usd) or previous_usd <= 0:
        return None
    return market_cap.value * previous_usd / previous_value


def load_company_info(company_info_dir: Path) -> dict[str, dict[str, Any]]:
    if not company_info_dir.exists():
        return {}

    rows: dict[str, dict[str, Any]] = {}
    for path in sorted(company_info_dir.glob("*.json")):
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue

        if not isinstance(payload, dict):
            continue

        for ticker, row in payload.items():
            if isinstance(row, dict):
                rows[str(ticker).upper()] = row

    return rows


def build_catalog(
    seed_configs: list[dict[str, Any]],
    *,
    company_info: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    companies: dict[str, dict[str, Any]] = {}
    target_tickers: list[str] = []
    target_pages: dict[str, dict[str, Any]] = {}
    reverse_links: dict[str, list[str]] = {}
    excluded = {
        str((config.get("target") or {}).get("ticker") or "").strip()
        for config in seed_configs
        if config.get("exclude_from_peer_comparison") is True
    }

    for config in seed_configs:
        target = config.get("target") or {}
        target_ticker = str(target.get("ticker") or "").strip()
        if not target_ticker:
            continue

        target_profile = normalize_company(
            {
                **target,
                "id": config.get("id"),
                "title": config.get("title"),
                "market_note": config.get("market_note"),
                "country": target.get("country") or infer_country(target_ticker),
                "is_target": target_ticker not in excluded,
            },
            company_info=company_info,
        )
        if target_ticker in excluded:
            target_profile["exclude_from_peer_comparison"] = True
        merge_company(companies, target_profile)
        if not target_profile["is_target"]:
            continue
        target_tickers.append(target_ticker)

        page_groups = []
        for group in config.get("peer_groups") or []:
            if group.get("active") is False:
                continue

            peers = []
            for peer in group.get("peers") or []:
                if peer.get("active") is False or str(peer.get("ticker") or "").strip() in excluded:
                    continue

                peer_profile = normalize_company(
                    {
                        **peer,
                        "country": peer.get("country") or infer_country(peer.get("ticker")),
                        "is_target": False,
                    },
                    company_info=company_info,
                )
                peer_ticker = peer_profile["ticker"]
                merge_company(companies, peer_profile)
                peers.append(peer_ticker)
                reverse_links.setdefault(peer_ticker, []).append(target_ticker)

            if peers:
                page_groups.append(
                    {
                        "group": {
                            "emoji": group.get("emoji"),
                            "name": group.get("name"),
                            "summary": group.get("summary"),
                        },
                        "peers": peers,
                    }
                )

        target_pages[target_ticker] = {"peer_groups": page_groups}

    add_reverse_peer_groups(target_pages, reverse_links)

    return {
        "companies": companies,
        "target_tickers": unique(target_tickers),
        "target_pages": target_pages,
    }


def add_reverse_peer_groups(target_pages: dict[str, dict[str, Any]], reverse_links: dict[str, list[str]]) -> None:
    for peer_ticker, linked_target_tickers in reverse_links.items():
        page = target_pages.setdefault(peer_ticker, {"peer_groups": []})
        existing_tickers = set(flatten_group_tickers(page["peer_groups"]))
        reverse_peers = [
            ticker
            for ticker in unique(linked_target_tickers)
            if ticker != peer_ticker and ticker not in existing_tickers
        ]
        if not reverse_peers:
            continue

        page["peer_groups"].append(
            {
                "group": {
                    "emoji": "↔",
                    "name": "연결된 대상 종목",
                    "summary": "이 종목을 peer로 보는 종목",
                },
                "peers": reverse_peers,
            }
        )


def normalize_company(
    raw: dict[str, Any],
    *,
    company_info: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    ticker = str(raw.get("ticker") or "").strip()
    if not ticker:
        raise ValueError(f"Company ticker missing: {raw}")

    info = (company_info or {}).get(ticker.upper(), {})
    company_description = info.get("description") or ""
    name_kr = info.get("name_kr") or raw.get("name_kr") or raw.get("name_en") or ticker
    name_en = info.get("name_en") or raw.get("name_en") or raw.get("name_kr") or ticker

    return {
        "id": raw.get("id") or ticker_to_id(ticker),
        "name_kr": name_kr,
        "name_en": name_en,
        "ticker": ticker,
        "country": info.get("country") or raw.get("country") or infer_country(ticker),
        "theme": raw.get("theme") or raw.get("sector") or company_description or raw.get("note") or "",
        "market_note": raw.get("market_note") or company_description or "",
        "sector": raw.get("sector") or info.get("primary_category") or "",
        "note": raw.get("note") or company_description or "",
        "title": raw.get("title") or "",
        "is_target": bool(raw.get("is_target")),
    }


def merge_company(companies: dict[str, dict[str, Any]], incoming: dict[str, Any]) -> None:
    ticker = incoming["ticker"]
    current = companies.get(ticker)
    if current is None:
        companies[ticker] = incoming
        return

    merged = {**current}
    for key, value in incoming.items():
        if value and not merged.get(key):
            merged[key] = value
    merged["is_target"] = bool(current.get("is_target") or incoming.get("is_target"))
    companies[ticker] = merged


def build_quote_snapshot(
    ticker: str,
    *,
    generated_at: datetime,
    no_fetch: bool,
    previous_quote: dict[str, Any] | None = None,
) -> dict[str, Any]:
    market_state = get_market_state(ticker, generated_at)
    def retain_or_empty(error: str, refresh_status: str) -> dict[str, Any]:
        if usable_previous_quote(previous_quote, ticker):
            snapshot = {
                **previous_quote,
                **market_state_fields(market_state, refresh_status=refresh_status),
            }
            if refresh_status == "error":
                snapshot.update(status="stale", error=error, last_checked_at=generated_at.isoformat())
            return snapshot
        return empty_quote(ticker, generated_at, error, market_state, refresh_status=refresh_status)

    if no_fetch:
        return retain_or_empty("not fetched", "not_fetched")

    if QUOTE_IMPORT_ERROR is not None:
        return retain_or_empty(f"quote source import failed: {QUOTE_IMPORT_ERROR}", "error")

    try:
        result = fetch_quote_result(ticker, market_state=market_state)
        if not math.isfinite(result.quote.price) or result.quote.price <= 0:
            raise MarketDataError(f"{ticker}: invalid quote price")
    except Exception as exc:
        return retain_or_empty(str(exc), "error")

    return quote_to_dict(
        result.quote,
        fetched_at=generated_at,
        source=result.source,
        market_state=market_state,
        refresh_status="fetched",
    )


def fetch_quote(ticker: str, *, market_state: MarketState | None = None) -> Quote:
    return fetch_quote_result(ticker, market_state=market_state).quote


def fetch_quote_result(ticker: str, *, market_state: MarketState | None = None) -> QuoteFetchResult:
    if is_korean_ticker and is_korean_ticker(ticker):
        return QuoteFetchResult(fetch_korean_quote(ticker), infer_source(ticker))

    if is_taiwan_ticker and is_taiwan_ticker(ticker):
        try:
            return QuoteFetchResult(fetch_latest_quote(ticker), "Yahoo Finance")
        except MarketDataError as yahoo_exc:
            try:
                return QuoteFetchResult(fetch_taiwan_quote(ticker), "TWSE")
            except MarketDataError as twse_exc:
                raise MarketDataError(
                    f"{ticker}: Yahoo Finance failed: {yahoo_exc}; TWSE fallback failed: {twse_exc}"
                ) from twse_exc

    include_prepost = ticker.upper() in {"FCX", "MU", "SCCO", "SNDK"}
    return QuoteFetchResult(fetch_latest_quote(ticker, include_prepost=include_prepost), infer_source(ticker))


def infer_quote_source(ticker: str, market_state: MarketState) -> str:
    if is_taiwan_ticker and is_taiwan_ticker(ticker):
        return "Yahoo Finance"
    return infer_source(ticker)


def quote_to_dict(
    quote: Quote,
    *,
    fetched_at: datetime,
    source: str,
    market_state: MarketState,
    refresh_status: str = "fetched",
) -> dict[str, Any]:
    return {
        "ticker": quote.ticker,
        "price": quote.price,
        "previous_close": quote.previous_close,
        "change": quote.change,
        "change_pct": quote.change_pct,
        "currency": quote.currency,
        "source": source,
        "fetched_at": fetched_at.isoformat(),
        "market_time": quote.timestamp.isoformat() if quote.timestamp else None,
        "basis_label": quote.basis_label,
        "status": "ok",
        "error": None,
        **market_state_fields(market_state, refresh_status=refresh_status),
    }


def empty_quote(
    ticker: str,
    fetched_at: datetime,
    error: str,
    market_state: MarketState,
    *,
    refresh_status: str,
) -> dict[str, Any]:
    return {
        "ticker": ticker,
        "price": None,
        "previous_close": None,
        "change": None,
        "change_pct": None,
        "currency": infer_currency(ticker),
        "source": infer_quote_source(ticker, market_state),
        "fetched_at": fetched_at.isoformat(),
        "market_time": None,
        "basis_label": None,
        "status": "error",
        "error": error,
        **market_state_fields(market_state, refresh_status=refresh_status),
    }


def market_state_fields(market_state: MarketState, *, refresh_status: str) -> dict[str, Any]:
    return {
        "market": market_state.market,
        "market_country": market_state.country,
        "market_timezone": market_state.timezone,
        "market_status": "open" if market_state.is_open else "closed",
        "market_status_reason": market_state.reason,
        "market_session": market_state.session_label,
        "refresh_status": refresh_status,
    }


def write_static_data(
    catalog: dict[str, Any],
    quotes: dict[str, dict[str, Any]],
    *,
    generated_at: datetime,
    output_dir: Path,
) -> None:
    stocks_dir = output_dir / "stocks"
    stocks_dir.mkdir(parents=True, exist_ok=True)

    companies = catalog["companies"]
    stock_index = []
    for ticker, company in sorted(companies.items(), key=lambda item: market_cap_sort_key(item[0], quotes)):
        quote = quotes[ticker]
        stock_index.append(
            {
                "id": company["id"],
                "ticker": ticker,
                "name_kr": company["name_kr"],
                "name_en": company["name_en"],
                "country": company["country"],
                "theme": company["theme"],
                "is_target": company["is_target"],
                "market_cap": quote.get("market_cap"),
                "market_cap_currency": quote.get("market_cap_currency"),
                "market_cap_usd": quote.get("market_cap_usd"),
                "summary_path": stock_summary_path(ticker),
            }
        )
        if company.get("exclude_from_peer_comparison"):
            stock_index[-1]["exclude_from_peer_comparison"] = True

    write_json(
        output_dir / "index.json",
        {
            "generated_at": generated_at.isoformat(),
            "stocks": stock_index,
            "featured_tickers": catalog["target_tickers"],
            "market_indices": [],
        },
    )

    for ticker, company in companies.items():
        page = catalog["target_pages"].get(ticker, {"peer_groups": []})
        peer_groups = []
        for group in page["peer_groups"]:
            peer_groups.append(
                {
                    "group": group["group"],
                    "peers": [
                        {
                            "company": companies[peer_ticker],
                            "quote": quotes[peer_ticker],
                            "summary_path": stock_summary_path(peer_ticker),
                        }
                        for peer_ticker in sorted(group["peers"], key=lambda value: market_cap_sort_key(value, quotes))
                    ],
                }
            )

        sources = sorted({quotes[t]["source"] for t in [ticker, *flatten_group_tickers(page["peer_groups"])]})
        write_json(
            stocks_dir / f"{ticker}.json",
            {
                "generated_at": generated_at.isoformat(),
                "company": company,
                "quote": quotes[ticker],
                "peer_groups": peer_groups,
                "sources": sources,
            },
        )


def market_cap_sort_key(ticker: str, quotes: dict[str, dict[str, Any]]) -> tuple[bool, float, str]:
    value = quotes.get(ticker, {}).get("market_cap_usd")
    if type(value) in {int, float} and math.isfinite(value) and value > 0:
        return False, -float(value), ticker
    return True, 0.0, ticker


def sync_frontend_data(output_dir: Path, frontend_data_dir: Path, *, defer_reports: bool = False) -> None:
    # Keep the served directory available while a local dev server is polling it.
    for source in frontend_sources(output_dir, defer_reports):
        destination = frontend_data_dir / source.relative_to(output_dir)
        destination.parent.mkdir(parents=True, exist_ok=True)
        temporary = destination.with_suffix(".json.tmp")
        shutil.copyfile(source, temporary)
        temporary.replace(destination)


def frontend_sources(output_dir: Path, defer_reports: bool):
    # Keep the generated reports (including fresh market caps) in output_dir.
    # CI publishes these namespaces in prebuild, including the historical gzip
    # files. Copying plain JSON first would also trigger a backup per report.
    for entry in output_dir.iterdir():
        if entry.is_dir():
            if defer_reports and entry.name in {"new-highs", "turnover"}:
                continue
            yield from entry.rglob("*.json")
        elif entry.suffix == ".json":
            yield entry


def write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".json.tmp")
    temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    temporary.replace(path)


def flatten_group_tickers(groups: list[dict[str, Any]]) -> list[str]:
    tickers = []
    for group in groups:
        tickers.extend(group["peers"])
    return tickers


def get_market_state(ticker: str, current_time: datetime) -> MarketState:
    country = infer_country(ticker)
    schedule = MARKET_SCHEDULES.get(country)
    if schedule is None:
        local_time = current_time.astimezone(KST)
        return MarketState(
            country=country,
            market="Unknown",
            timezone="Asia/Seoul",
            is_open=False,
            is_pre_open=False,
            should_fetch=False,
            local_time=local_time,
            reason="market schedule not configured",
            session_label="-",
        )

    timezone = str(schedule["timezone"])
    local_time = current_time.astimezone(ZoneInfo(timezone))
    sessions = schedule["sessions"]
    session_label = format_sessions(sessions)

    if local_time.weekday() >= 5:
        return MarketState(
            country=country,
            market=str(schedule["market"]),
            timezone=timezone,
            is_open=False,
            is_pre_open=False,
            should_fetch=False,
            local_time=local_time,
            reason=f"weekend in {timezone}",
            session_label=session_label,
        )

    local_clock = local_time.time()
    first_open_time = sessions[0][0]
    is_open = any(start <= local_clock < end for start, end in sessions)
    is_pre_open = local_clock < first_open_time
    final_close_time = sessions[-1][1]
    final_close = datetime.combine(local_time.date(), final_close_time, tzinfo=ZoneInfo(timezone))
    post_close_deadline = final_close + timedelta(minutes=POST_CLOSE_FETCH_GRACE_MINUTES)
    is_post_close_refresh_window = final_close <= local_time <= post_close_deadline
    should_fetch = is_open or is_post_close_refresh_window

    if is_open:
        reason = "regular session open"
    elif is_pre_open:
        reason = f"before regular session open in {timezone}"
    elif is_post_close_refresh_window:
        reason = f"post-close refresh window until {post_close_deadline:%H:%M} in {timezone}"
    else:
        reason = f"outside refresh window in {timezone}"

    return MarketState(
        country=country,
        market=str(schedule["market"]),
        timezone=timezone,
        is_open=is_open,
        is_pre_open=is_pre_open,
        should_fetch=should_fetch,
        local_time=local_time,
        reason=reason,
        session_label=session_label,
    )


def format_sessions(sessions: tuple[tuple[time, time], ...]) -> str:
    return ", ".join(f"{start:%H:%M}-{end:%H:%M}" for start, end in sessions)


def parse_now(raw_value: str) -> datetime:
    try:
        value = datetime.fromisoformat(raw_value)
    except ValueError as exc:
        raise SystemExit("--now must be ISO 8601, for example 2026-05-14T10:00:00+09:00") from exc

    if value.tzinfo is None:
        return value.replace(tzinfo=KST)
    return value


def stock_summary_path(ticker: str) -> str:
    return f"data/stocks/{ticker}.json"


def ticker_to_id(ticker: str) -> str:
    return ticker.lower().replace(".", "_").replace("-", "_")


def infer_country(ticker: str | None) -> str:
    if not ticker:
        return "-"
    upper = ticker.upper()
    if upper.endswith(".KS") or upper.endswith(".KQ"):
        return "한국"
    if upper.endswith(".T"):
        return "일본"
    if upper.endswith(".TW") or upper.endswith(".TWO"):
        return "대만"
    if upper.endswith(".HK"):
        return "홍콩"
    if upper.endswith(".SS") or upper.endswith(".SZ"):
        return "중국"
    return "미국"


def infer_currency(ticker: str) -> str:
    country = infer_country(ticker)
    return {
        "한국": "KRW",
        "일본": "JPY",
        "대만": "TWD",
        "홍콩": "HKD",
        "중국": "CNY",
    }.get(country, "USD")


def infer_source(ticker: str) -> str:
    country = infer_country(ticker)
    if country == "한국":
        return "Naver Finance / TradingView"
    if ticker.upper().endswith(".TWO"):
        return "Yahoo Finance"
    if country == "대만":
        return "TWSE"
    return "Yahoo Finance"


def unique(values: list[str]) -> list[str]:
    seen = set()
    result = []
    for value in values:
        if value in seen:
            continue
        seen.add(value)
        result.append(value)
    return result


if __name__ == "__main__":
    main()
