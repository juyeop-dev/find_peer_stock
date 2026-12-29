"""Merge historical issuer statements into existing stock-information archives.

Use a clean checkout and the downloaded sources described in the worklog.
Always preserve stored statements. Derived flows never include EPS or ratios.
"""
import argparse
import calendar
from collections import Counter, defaultdict
import csv
from datetime import date
import gzip
import hashlib
from itertools import groupby
import json
import math
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PACKS = ROOT / 'data/stock-information'
FLOW = ('revenue', 'operating_income', 'net_income')
INDICATORS = ('eps', 'bps', 'per')
ENDS = ('03-31', '06-30', '09-30', '12-31')
START = '1998-01-01'
AS_OF = '2026-12-29'


def num(value):
    if value in (None, ''):
        return None
    n = float(value)
    if math.isfinite(n):
        return int(n) if n.is_integer() else n


def delta(total, prior):
    return {k: round(total[k] - prior[k], 4) for k in FLOW
            if total.get(k) is not None and prior.get(k) is not None}


def statement(kind, end, currency, source, url, values):
    fields = {k: v for k, v in values.items() if v is not None}
    if START <= end <= AS_OF and any(k in fields for k in FLOW):
        assert date.fromisoformat(end) and url.startswith('https://')
        return dict(type=kind, period_end=end, currency=currency, source=source, source_url=url, **fields)


def korea(folder, codes):
    tags = dict(Revenue='revenue', OperatingIncomeLoss='operating_income',
                ProfitLoss='net_income', BasicEarningsLossPerShare='eps')
    with (folder/'kr.csv').open(encoding='utf8') as f:
        for code, lines in groupby(csv.reader(f), key=lambda r: r[0]):
            if code not in codes:
                continue
            ticker = codes[code]
            periods = {}
            for _, y, report, scope, receipt, tag, current, cumulative, prev, older in lines:
                q = {'11011': 4, '11013': 1, '11012': 2, '11014': 3}.get(report)
                if not q:
                    continue
                for lag, amount in enumerate([current, prev, older] if q == 4 else [current]):
                    if num(amount) is None:
                        continue
                    key = int(y)-lag, q
                    rank = (lag, scope != 'CFS', -int(receipt))
                    if key not in periods or rank < periods[key][0]:
                        periods[key] = rank, scope, receipt, {}, {}
                    best, _, _, values, ytd = periods[key]
                    if rank == best:
                        values.setdefault(tags[tag], num(amount))
                        if not lag and num(cumulative) is not None:
                            ytd.setdefault(tags[tag], num(cumulative))
            for (y, q), (rank, scope, receipt, fields, _) in periods.items():
                end = f'{y}-{ENDS[q-1]}'
                url = 'https://dart.fss.or.kr/dsaf001/main.do?rcpNo=' + receipt
                source = 'DART ' + ('연결' if scope == 'CFS' else '별도')
                if rank[0]:
                    source += ' 비교표시'
                yield ticker, statement('annual' if q == 4 else 'quarterly', end, 'KRW', source, url, fields)
                third = periods.get((y, 3))
                if q == 4 and not rank[0] and third and scope == third[1]:
                    flows = delta(fields, third[4])
                    if flows.get('revenue', 0) >= 0:
                        row = statement('quarterly', end, 'KRW', source+' 연간−3분기 누적', url, flows)
                        if row:
                            row['prior_url'] = url.replace(receipt, third[2])
                            yield ticker, row


def china(folder):
    concepts = dict(TOTAL_OPERATE_INCOME='revenue', OPERATE_PROFIT='operating_income',
                    PARENT_NETPROFIT='net_income', BASIC_EPS='eps', BPS='bps')
    for year in range(1998, 2027):
        previous = {}
        for q, month in enumerate(ENDS, 1):
            end = f'{year}-{month}'
            if end > AS_OF:
                continue
            entries = defaultdict(dict)
            for name in ('RPT_DMSK_FN_INCOME', 'RPT_LICO_FN_CPD'):
                prefix = f'{name}-{year}-{q}-'
                first = folder/(prefix+'1.json')
                result = json.loads(first.read_bytes()).get('result')
                if not result:
                    continue
                for page in range(1, result['pages']+1):
                    data = json.loads((folder/f'{prefix}{page}.json').read_bytes())['result']['data']
                    for r in data:
                        t = r['SECUCODE'].replace('.SH', '.SS')
                        if not t.startswith(('0','3','6')) or not t.endswith(('.SZ','.SS')):
                            continue
                        assert (r.get('REPORT_DATE') or r['REPORTDATE'])[:10] == end
                        for k, field in concepts.items():
                            if r.get(k) is not None:
                                entries[t].setdefault(field, num(r[k]))
            for t, fields in entries.items():
                url = 'https://data.eastmoney.com/bbsj/'+str(year)+month[:2]+'/lrb.html'
                src = '东方财富 · 지배주주 순익'
                if q == 4:
                    yield t, statement('annual', end, 'CNY', src, url, fields)
                if q == 1:
                    yield t, statement('quarterly', end, 'CNY', src, url, fields)
                elif t in previous:
                    flows = delta(fields, previous[t])
                    if flows.get('revenue', 0) >= 0:
                        flows['bps'] = fields.get('bps')
                        yield t, statement('quarterly', end, 'CNY', src+' · 누적 차감', url, flows)
                elif q == 2:
                    yield t, statement('semiannual', end, 'CNY', src, url, fields)
            previous = entries


def mops_table(text):
    """Read YTD thousands of NT dollars and basic EPS in NT dollars."""
    labels = {'營業收入':'revenue', '營業利益（損失）':'operating_income', '營業利益':'operating_income',
              '本期淨利（淨損）':'net_income', '基本每股盈餘（元）':'eps'}
    columns = {}
    for line in re.findall(r'<tr\b[^>]*>(.*?)</tr>', text, re.S | re.I):
        cells = [re.sub(r'\s+', '', re.sub('<[^>]+>', '', t)) for t in
                 re.findall(r'<t[hd]\b[^>]*>(.*?)</t[hd]>', line, re.S | re.I)]
        if not cells:
            continue
        if cells[0] == '公司代號':
            columns = {i: labels[c] for i,c in enumerate(cells) if c in labels}
            width = len(cells)
        elif columns and len(cells) == width and re.fullmatch(r'\d{4}', cells[0]):
            fields = {}
            for i, name in columns.items():
                value = cells[i].replace(',', '')
                if re.fullmatch(r'-?\d+(?:\.\d+)?', value):
                    fields[name] = num(value) * (1 if name == 'eps' else 1000)
            if fields:
                yield cells[0], fields


def mops(folder):
    for market, suffix in [('sii','.TW'), ('otc','.TWO')]:
        for year in range(2013,2027):
            prior = {}
            for q, month in enumerate(ENDS,1):
                end = f'{year}-{month}'
                if end > AS_OF:
                    continue
                text = (folder/f'mops-{market}-{year}-{q}.html').read_text('utf8')
                assert '仟元' in text and '累計' in text, (market,end)
                entries = dict(mops_table(text))
                assert len(entries) > 300, (market, end, len(entries))
                for code, values in entries.items():
                    t = code+suffix
                    url = 'https://mopsov.twse.com.tw/mops/web/t163sb04'
                    if q == 4:
                        yield t, statement('annual',end,'TWD','公開資訊觀測站',url,values)
                    if q == 1:
                        yield t, statement('quarterly',end,'TWD','公開資訊觀測站',url,values)
                    elif code in prior:
                        fields = delta(values,prior[code])
                        if fields.get('revenue',0) >= 0:
                            yield t, statement('quarterly',end,'TWD','公開資訊觀測站 · 누적 차감',url,fields)
                prior = entries


def taiwan(folder):
    tags = {'Revenue':'revenue', 'OperatingIncome':'operating_income', 'IncomeAfterTaxes':'net_income',
            'IncomeAfterTax':'net_income', 'EPS':'eps'}
    for file in folder.glob('taiwan-*.json'):
        t = file.stem[7:]
        code = t.split('.')[0]
        periods = defaultdict(dict)
        for r in json.loads(file.read_bytes())['data']:
            assert r['stock_id'] == code
            if r['type'] in tags and num(r['value']) is not None:
                periods[r['date']][tags[r['type']]] = num(r['value'])
        url = 'https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockFinancialStatements&data_id='+code+'&start_date=1998-01-01'
        for end, fields in periods.items():
            yield t, statement('quarterly', end, 'TWD', 'FinMind', url, fields)
            if end.endswith('-12-31'):
                quarters = [periods.get(end[:5]+m, {}) for m in ENDS]
                values = {k: sum(r[k] for r in quarters) for k in FLOW if all(k in r for r in quarters)}
                yield t, statement('annual', end, 'TWD', 'FinMind · 4분기 합계', url, values)


def japan(folder):
    tags = {'売上高':'revenue', '営業利益':'operating_income', '純利益':'net_income', '総資産':'total_assets',
            '営業CF':'operating_cash_flow', 'EPS':'eps', 'BPS':'bps', '株価収益率':'per'}
    periods = defaultdict(dict)
    with (folder/'japan.csv').open(encoding='utf-8-sig') as f:
        for code, _, _, closing, year, tag, value, _, doc, _ in csv.reader(f):
            if tag not in tags or not closing.endswith('月期') or not closing[:-2].isdigit() or not doc.isalnum():
                continue
            month = int(closing[:-2])
            end = date(int(year), month, calendar.monthrange(int(year),month)[1]).isoformat()
            periods[code+'.T', end, doc][tags[tag]] = num(value)
    for (t, end, doc), values in periods.items():
        yield t, statement('annual', end, 'JPY', 'EDINET', 'https://disclosure2.edinet-fsa.go.jp/WZEK0040.aspx?'+doc, values)


def usa(folder, verified):
    tags = dict(Revenues='revenue', SalesRevenueNet='revenue', OperatingIncomeLoss='operating_income',
                RevenueFromContractWithCustomerExcludingAssessedTax='revenue', NetIncomeLoss='net_income',
                EarningsPerShareBasic='eps')
    with (folder/'us.csv').open(encoding='utf8') as f:
        next(f)
        for (cik, end, q), lines in groupby(csv.reader(f), key=lambda r: (int(r[0]), r[2], r[3])):
            if cik not in verified:
                continue
            for accession, facts in groupby(lines, key=lambda r: r[1]):
                fields = {}
                for _, _, _, _, tag, amount, _ in facts:
                    if num(amount) is not None:
                        fields.setdefault(tags[tag], num(amount))
                if not any(k in fields for k in FLOW):
                    continue
                day = end[:4]+'-'+end[4:6]+'-'+end[6:]
                url = f"https://www.sec.gov/Archives/edgar/data/{cik}/{accession.replace('-', '')}/"
                row = statement('annual' if q == '4' else 'quarterly', day, 'USD', 'SEC · 월말 기준', url, fields)
                if row:
                    row.update(cik=cik, accession=accession)
                    for ticker in verified[cik]:
                        yield ticker, row
                break


def merge(info, added):
    rows = {(r['type'], r['period_end'], r['currency']): r for r in info['financials']}
    covered = {key[:2] for key in rows}
    for row in added:
        key = row['type'], row['period_end'], row['currency']
        # SEC's bulk tables normalize 52/53-week fiscal dates to month ends.
        # Prefer the actual filing date already stored. Only transfer EPS
        # when at least one nonzero reported flow confirms the match.
        if row.get('cik') and key[:2] not in covered:
            day = date.fromisoformat(key[1])
            nearby = [k for k in rows if k[0] == key[0] and
                      abs((date.fromisoformat(k[1])-day).days) <= 15]
            if nearby:
                if len(nearby) != 1 or nearby[0][2] != key[2]:
                    continue
                key = nearby[0]
                if not any(row.get(k) and rows[key].get(k) == row[k] for k in FLOW):
                    continue
        old = rows.get(key)
        if key[:2] not in covered:
            rows[key] = row
            covered.add(key[:2])
        elif old is not None:
            for field in INDICATORS:
                if old.get(field) is None and row.get(field) is not None:
                    old[field] = row[field]
                    old.update(indicator_source=row['source'], indicator_url=row['source_url'])
    final = sorted(rows.values(), key=lambda r: (r['period_end'],r['type']))
    info.update(financials=final, requested_start=START)
    if not final:
        return
    info.setdefault('financial_coverage', {}).update(first_period=final[0]['period_end'], latest_period=final[-1]['period_end'])
    for year, period in groupby(final, key=lambda r: r['period_end'][:4]):
        coverage = info.get(f'historical_{year}_coverage')
        if coverage is not None:
            counts = Counter(r['type'] for r in period)
            coverage.update(periods=counts.total(), annual_periods=counts['annual'], quarterly_periods=counts['quarterly'])


def backfill(folder):
    universe = json.loads((folder/'stock-information.json').read_bytes())
    history = json.loads((folder/'stock-history.json').read_bytes())
    korea_codes = {t.split('.')[0]: t for t, data in universe.items() if t.endswith(('.KS','.KQ'))
                   and {v[5:10] for v in data[2] if v.endswith('_a')} == {'12-31'}}
    verified = defaultdict(set)
    for path in PACKS.glob('*.json.gz'):
        for ticker, info in json.load(gzip.open(path)).items():
            ids = {r['cik'] for r in info['financials'] if r.get('cik')}
            if len(ids) == 1:
                verified[int(ids.pop())].add(ticker)
    targets = universe.keys() | history.keys()
    extra = defaultdict(list)
    for source in (korea(folder,korea_codes), china(folder), mops(folder), taiwan(folder), japan(folder), usa(folder,verified)):
        for ticker, row in source:
            if ticker in targets and row:
                extra[ticker].append(row)
        print('Collected',len(extra),flush=True)
    for t, rows in json.loads((ROOT/'data/seed/legacy_financials.json').read_bytes()).items():
        extra[t] = rows + extra[t]
    out = folder/'packs'
    out.mkdir(exist_ok=True)
    for path in sorted(PACKS.glob('*.json.gz')):
        entries = json.load(gzip.open(path))
        for ticker in history.keys()-universe.keys():
            if hashlib.sha256(ticker.encode()).hexdigest()[0] == path.name[0]:
                entries[ticker] = dict(ticker=ticker, fetched_at=AS_OF+'T00:00:00Z', financials=[], quote=None, metrics={}, warnings=[])
        for t, info in entries.items():
            merge(info, extra[t])
        raw = json.dumps(entries, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()
        (out/path.name).write_bytes(gzip.compress(raw, compresslevel=6, mtime=0))
        print('Checked',path.name,flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('folder', type=Path)
    backfill(parser.parse_args().folder)
