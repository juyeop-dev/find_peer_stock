"""Extract narrow XBRL tables from downloaded DART and SEC parquet snapshots.

Run with DuckDB installed, passing the directory holding the original parquet files.
The resulting local CSVs are inputs to backfill_reported_history.py.
"""
from pathlib import Path
import argparse


def extract(directory, market):
    import duckdb
    db = duckdb.connect()
    db.execute("set threads=4")
    db.execute("set memory_limit='3GB'")
    if market == 'kr':
        files = sorted(str(p) for p in directory.glob('??????.parquet') if p.stem.isdigit())
        db.read_parquet(files, union_by_name=True, filename=True).create_view('reports')
        db.execute("""COPY (
            SELECT stock_code, bsns_year, reprt_code, fs_div, rcept_no, split_part(account_id,'_',2) AS tag,
                   try_cast(thstrm_amount as double) AS amount,
                   try_cast(thstrm_add_amount as double) AS cumulative,
                   try_cast(frmtrm_amount as double) AS previous, try_cast(bfefrmtrm_amount as double) AS older
            FROM reports
            WHERE currency='KRW' AND ends_with(filename,stock_code || '.parquet')
              AND sj_div IN ('IS','CIS') AND fs_div IN ('CFS','OFS')
              AND split_part(account_id,'_',2) IN ('Revenue','OperatingIncomeLoss','ProfitLoss','BasicEarningsLossPerShare')
              AND account_detail='-' AND length(rcept_no)=14
            ORDER BY stock_code,bsns_year,reprt_code,fs_div,rcept_no DESC,sj_div DESC
        ) TO ? (HEADER)""", [str(directory/'kr.csv')])
    if market == 'us':
        for prefix in ('num','sub'):
            db.read_parquet(str(directory/f'{prefix}-*.parquet'), union_by_name=True).create_view(prefix)
        db.execute("""COPY (
            SELECT s.cik, s.adsh, n.ddate, n.qtrs, n.tag, try_cast(n.value AS double) AS amount, s.filed
            FROM num n INNER JOIN sub s ON s.adsh=n.adsh
            WHERE s.form IN ('10-K','10-Q','10-K/A','10-Q/A') AND n.version LIKE 'us-gaap/%'
              AND coalesce(n.segments,'')='' AND coalesce(n.coreg,'')=''
              AND n.qtrs IN ('1','4') AND n.ddate BETWEEN '19980101' AND '20261229'
              AND ((n.tag='EarningsPerShareBasic' AND n.uom IN ('USD/shares','USD'))
                OR (n.tag IN ('Revenues','RevenueFromContractWithCustomerExcludingAssessedTax',
                    'SalesRevenueNet','OperatingIncomeLoss','NetIncomeLoss') AND n.uom='USD'))
            ORDER BY s.cik,n.ddate,n.qtrs,s.filed DESC,s.adsh,n.tag
        ) TO ? (HEADER)""", [str(directory/'us.csv')])


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    parser.add_argument("market", choices=['us', 'kr'])
    args = parser.parse_args()
    extract(args.directory, args.market)
