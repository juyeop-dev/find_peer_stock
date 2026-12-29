# 종목별 실적과 주가 지표 | 2026-12-29

기업 실적은 회계기간 종료일, 주가 지표는 달력 기간의 마지막 저장 거래일을 기준으로 한다. 주가 기록이 있는 25,168개 종목과 별도 기업 정보가 있는 6개 종목을 대조했다. 같은 기간의 다른 통화 행도 원본과 대조했다. 실적이 없는 날짜에 매출이나 이익을 가정하지 않는다.

[전체 집계](../../data/information-audit/reported-history.json)와 [종목별 확인표](../../data/information-audit/reported-history.csv.gz)에서 최초 일봉일과 연간·분기 시작일, 건수, 자료가 있는 연도를 확인할 수 있다. 종목별 확인표는 이번 갱신 시점의 기록이다. `report_years`는 하나 이상의 실적 행이 있는 연도이며, 네 분기 모두 있다는 뜻은 아니다. 1998년 일봉이 있는 1,772종목 중 338종목에서 같은 해 실적을 확보했다. 1998년 실적이 있는 전체 1,068종목에는 당시 일봉이 없는 종목도 포함된다.

## 출처와 계산

- 한국은 금융감독원 [DART](https://opendart.fss.or.kr/disclosureinfo/fnltt/dwld/main.do) XBRL을 정리한 [Dartlab 데이터](https://huggingface.co/datasets/eddmpython/dartlab-data)에서 12월 결산을 확인한 종목의 원화 손익계산서와 기본 EPS를 추출했다. eddmpython의 CC BY 4.0 자료를 가공했다. 연결을 우선하며 이전 연간 수치는 비교표시 열까지 확인했다. 4분기는 같은 연결 또는 별도 기준의 연간 금액에서 3분기 누적액을 차감했다. 현대전자·하이닉스와 삼성전자, Microsoft의 초기 자료는 [행별 출처](../../data/seed/legacy_financials.json)를 참조한다. 현대전자 1998년 순손실은 거래소 결산 보도의 부호를 따랐다.
- 미국은 [SEC 재무제표 데이터](https://www.sec.gov/data-research/sec-markets-data/financial-statement-data-sets)의 [Parquet 변환본](https://huggingface.co/datasets/syncster-data/economic-data/tree/main/sec/financial_statements)을 사용했다. 기존 매칭 CIK가 유일한 경우에만 10-K·10-Q의 US GAAP 비부문 단일 분기와 연간 수치를 사용했다. SEC 자료의 월말 표기와 기존 실제 결산일이 근접하면 기존 행을 보존했다. 2009년 이전 자료와 미확인 종목은 공백이 크다.
- 중국은 [东方财富](https://data.eastmoney.com/bbsj/199812/lrb.html)의 A주 손익계산서와 실적 발표 자료에서 매출·영업이익·지배주주 순이익과 주당 지표를 추출했다. 일본은 [EDINET](https://disclosure2.edinet-fsa.go.jp/)의 [연간 자료](https://github.com/chippi-create/edinet-jikeiretsu/blob/main/data/timeseries.csv)를 사용했다. 일본의 초기 연도와 분기는 불완전하다.
- 대만은 [공개정보관측소](https://mopsov.twse.com.tw/mops/web/t163sb04)의 2013년 이후 상장·장외시장 누적 공시와 [FinMind](https://finmindtrade.com/)의 개별 분기 자료를 사용했다. 누적액은 직전 누적액이 있을 때만 개별 분기로 차감했다. FinMind는 네 분기가 모두 있는 항목만 연간 합계를 산출했다. 주당 지표를 차감하거나 합산하지 않는다.
- 영업이익률·순이익률은 동일 행의 이익을 양수인 매출로 나눈다. 주가 표는 일봉 종가로 전기 대비 등락률과 직전 364일의 최고·최저 종가를 계산한다. 빈 기간을 건너뛴 등락률은 제공하지 않는다. 과거 분할 전후의 주당 수치와 현재 주가를 결합하지 않는다. 현재 지표는 별도 표에 표시한다.

## 처리 파일

`scripts/extract_reported_history.py`는 원본을 보관한 디렉터리에서 종목코드별 DART Parquet와 SEC 분기별 num·sub Parquet를 읽는다. `scripts/backfill_reported_history.py`는 두 추출 CSV와 시세·정보 목록, 국가별 원본에서 새 묶음을 별도 packs 폴더로 생성한다. 이번 수집에 사용한 내려받기 파일과 작업 로그는 별도 작업본 financial_release/.work에 보관했다. 배포에는 갱신된 data/stock-information 묶음을 사용한다.
