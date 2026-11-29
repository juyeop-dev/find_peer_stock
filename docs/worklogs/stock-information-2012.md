# 2012년 데이터 확장

- 국내 신고가·거래대금·일일 반등·섹터·수급·지수와 코스피 리플레이를 각각 248거래일 추가했다. 당시 KRX 원본은 485,169개 행이다. 섹터에는 현재 업종 분류를 적용했고 거래대금은 당일 KRX 집계액을 사용했다. [2012년 KRX 원본](https://github.com/FinanceData/marcap/blob/eeed0817d1478597b738a3a6149c170ec7e3f4cb/data/marcap-2012.parquet)
- 신고가와 거래대금은 각각 한국 248일, 미국 250일, 일본 248일, 중국 243일, 대만 250일, 유럽 257일로 총 1,496거래일분이다. 미국·일본·중국과 대만 202일의 거래대금은 보관 일봉의 종가와 거래량으로 추정했다. 대만은 토요일 세 거래일을 포함한 48일에 두 거래소 원본 금액을 사용했다. [대만증권거래소 거래일 기록](https://www.twse.com.tw/downloads/zh/about/company/factbook/2013/3.01.htm)
- 유럽은 거래소 네 곳의 개장일을 대조하고 1,603종목의 거래 일봉을 확인했다. 거래대금 추정치는 같은 날짜의 ECB 환율로 미달러 환산했다. ECB 휴무일에 거래한 런던 종목은 연준의 당일 환율을 적용했다. [ECB 환율 원본](https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.xml) · [연준 환율](https://www.federalreserve.gov/releases/h10/hist/)
- 신용융자 249보고일을 추가했다. FreeSIS 미러의 2013년 248보고일을 기존 전체·코스피·코스닥 값과 대조했다. [FreeSIS 원본 미러](https://github.com/HighRiskLowYield/tscs-korea-tracker/blob/09dad08fce5b48e24d1785ae96b841564924b6ba/kofia_credit_components_daily.csv)
- 2,247종목의 미국 확정 실적 9,958건을 연결했다. 공시 원본 9,971건을 보관했으며 연결할 종목 정보가 없는 세 종목은 감사 기록에 남겼다. [SEC EDGAR XBRL Frames](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)
- 보관 일봉에서 통화와 같은 날짜의 가격 조정 기준을 대조하고 일봉을 보강했다. 2012년 거래일 관측이 하나 이상 있는 일봉은 10,135종목이다. 제공 범위는 종목마다 다르다.

- 금 연속선물 일봉 250개를 리플레이에 추가했다. 2013년과 겹친 23거래일의 시가·고가·저가·종가·수정종가가 기존 자료와 일치했다. [Yahoo Finance 금 선물 원본](https://finance.yahoo.com/quote/GC%3DF/history/)

해외 신고가는 확인 가능한 종목을 대상으로 집계했다. 집계 원본의 경계에서 고가의 실제 날짜를 확정할 수 없는 경우와 일봉·집계 원본의 가격 기준이 다른 경우는 감사 기록에 남겼다. 대만 토요일 시세는 거래소 원본과 앞뒤 거래일의 수정 일봉 기준을 확인했다.

2012년 수급 API는 Cloudflare Worker 버전 `01a7e318-5ac4-4f2a-ad7a-a504fc73a25d`에 반영했다. 운영 API에서 연초, 연중, 연말 거래일의 코스피·코스닥 수급과 지수를 확인했다. Pages의 2012년 검증은 `scripts/audit_publication_2012.py`로 실행한다.
