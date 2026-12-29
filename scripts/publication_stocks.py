"""Single-pass checks over multi-year price and financial statement archives."""
from urllib.parse import quote

from deployment_history_2014 import trading_dates_2014
from pages_data import EARLY_YEARS as EARLY
from publication_readers import load
from stock_chart_history import ROOT, sector_closes


COVERAGE = (2014, 2015, 2016)


def verify_prices(public):
    counts = {}
    dated_listings = (public / "sectors/profiles.json.gz").is_file()
    benchmarks = {year: load(ROOT / f"data/information-audit/{year}/price-collection.json")
                  .get("verified_key_listings", {}).copy() for year in EARLY}
    years = {year: {"updated_listings": 0, "published_observations": 0} for year in EARLY}
    config = load(ROOT / "data/market-closures/2014.json")
    allowed = trading_dates_2014(config)
    source_calendar = load(ROOT / 'data/information-audit/2014/source-price-calendar.json.gz')['listings']
    markets = {row['ticker']: row['market'] for row in load(ROOT / 'data/information-audit/2014/coverage-results.json')}
    saturday = load(ROOT / 'data/information-audit/2014/taiwan-official-recovery-2014-12-27.json')['members']
    saturday_prices = {}
    for symbol, proof in saturday.items():
        exchange, code = symbol.split(':', 1)
        close = proof['original_bar']['close'] * proof['factor']
        saturday_prices[code + ('.TW' if exchange == 'TWSE' else '.TWO')] = ['2014-12-27', close, close]
    verified_source_calendars, verified_saturdays = set(), set()
    histories = price_points = 0
    quotes = sector_closes(ROOT / "data/sectors/daily") if dated_listings else {}
    for path in (ROOT / "data/stock-history").glob("*.gz"):
        for ticker, value in load(path).items():
            filename = quote(ticker, safe="").replace("%", "~") + ".json.gz"
            published = load(public / "stock-history" / filename)
            assert published["ticker"] == ticker and published["currency"] == value["currency"], ticker
            assert published["prices"] == value["prices"], ticker
            expected = dict(value)
            if value['currency'] == 'KRW' and ticker in quotes:
                expected['sector_quotes'] = quotes[ticker]
            if 'prior_snapshots' in expected:
                primary_dates = {point[0] for point in value['prices']}
                expected['prior_snapshots'] = [curve for curve in value['prior_snapshots']
                    if value['currency'] == curve['currency'] == 'KRW' and curve.get('complete_history')
                    and any(point[0] not in primary_dates for point in curve['prices'])]
            assert published == expected, (ticker, 'Price archive values or metadata changed')
            year_prices = {point[0]: point for point in published['prices'] if point[0].startswith('2014-')}
            if ticker in source_calendar:
                original = source_calendar[ticker]
                assert published['currency'] == original['currency'], (ticker, 'Original 2014 currency changed')
                assert set(original['dates']) <= year_prices.keys(), (ticker, 'Verified source sessions missing from the public curve', sorted(set(original['dates'])-year_prices.keys()))
                verified_source_calendars.add(ticker)
            market = markets.get(ticker, 'taiwan' if ticker.endswith(('.TW', '.TWO')) else None)
            if market in allowed:
                for curve in [published, *published.get('prior_snapshots', [])]:
                    assert all(not point[0].startswith('2014-') or point[0] in allowed[market] for point in curve['prices']), (ticker, 'Closed-session value in regular public curve')
            if ticker in saturday_prices:
                assert published['currency'] == 'TWD' and year_prices.get('2014-12-27') == saturday_prices[ticker], (ticker, 'Official Saturday not retained in the public primary curve')
                verified_saturdays.add(ticker)
            price_points += len(published['prices']) + sum(len(curve['prices']) for curve in published.get('prior_snapshots', []))
            assert all(not row.get("rejected_daily_granularity") for row in published.get("prior_snapshots", [])), ticker
            histories += 1
            verify_early_prices(ticker, value, benchmarks, years)
    for year in EARLY:
        assert not benchmarks[year], (year, sorted(benchmarks[year]))
        assert years[year]["updated_listings"] > 0, year
    counts.update(continuous_stock_histories=histories, losslessly_verified_price_points=price_points)
    assert verified_source_calendars == set(source_calendar)
    assert verified_saturdays == set(saturday_prices)
    counts.update(verified_source_2014_price_calendars=len(verified_source_calendars), verified_taiwan_saturday_prices=len(verified_saturdays))
    return {"annual": {str(y): result for y, result in years.items()}, "totals": counts}


def verify_early_prices(ticker, value, benchmarks, years):
    # Full price equality above also proves equality for every year subset.
    selected = {year for year in EARLY if year <= 2009 or ticker in benchmarks[year]
                or value.get(f"historical_{year}_extension")}
    lengths = {str(year): 0 for year in selected}
    for point in value["prices"]:
        day = point[0]
        prefix = day[:4]
        if prefix in lengths and day[4:5] == "-":
            lengths[prefix] += 1
    for year in selected:
        n = lengths[str(year)]
        if ticker in benchmarks[year]:
            assert n == benchmarks[year].pop(ticker), (ticker, year, n)
        years[year]["updated_listings"] += int(bool(value.get(f"historical_{year}_extension")))
        years[year]["published_observations"] += n


def verify_financials(public):
    totals = {str(y): {"listings": 0, "periods": 0} for y in (*EARLY, 2013)}
    information = 0
    for path in sorted((ROOT / "data/stock-information").glob("*.gz")):
        for ticker, value in load(path).items():
            name = quote(ticker, safe="").replace("%", "~")
            published = load(public / "stock-information" / f"{name}.json.gz")
            assert published["ticker"] == ticker, ticker
            for field in ("financials", "quote", "metrics", *(f"historical_{y}_coverage" for y in COVERAGE)):
                assert published.get(field) == value.get(field), (ticker, field)
            seen = set()
            for entry in value["financials"]:
                year = entry["period_end"].split("-", 1)[0]
                if year in totals:
                    totals[year]["periods"] += 1
                    seen.add(year)
            for year in seen:
                totals[year]["listings"] += 1
            information += 1
    for year in EARLY:
        expected = load(ROOT / f"data/information-audit/{year}/sec-applied.json")
        for key, n in totals[str(year)].items():
            assert n >= expected[key], (year, key, n)
    baseline = load(ROOT / "data/information-audit/reported-history.json")["years"]
    for year, actual in totals.items():
        assert all(actual[k] >= baseline[year][k] for k in ("listings","periods")), (year, actual)
    totals["2013"]["reported_periods"] = totals["2013"].pop("periods")
    return {"annual": totals, "information_snapshots": information}
