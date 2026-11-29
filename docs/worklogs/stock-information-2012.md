# 2012년 데이터 확장

- 국내 신고가·거래대금·일일 반등·섹터·수급·지수와 코스피 리플레이를 각각 248거래일 추가했다. 당시 KRX 원본은 485,169개 행이다. 섹터에는 현재 업종 분류를 적용했고 거래대금은 당일 KRX 집계액을 사용했다. [2012년 KRX 원본](https://github.com/FinanceData/marcap/blob/eeed0817d1478597b738a3a6149c170ec7e3f4cb/data/marcap-2012.parquet)
- 거래대금은 한국 248일, 미국 250일, 일본 248일, 중국 243일, 대만 250일로 총 1,239거래일분이다. 미국·일본·중국과 대만 202일은 보관된 종가와 거래량으로 추정했다. 대만은 토요일 세 거래일을 포함한 48일에 두 거래소 원본 금액을 사용했다. [대만증권거래소 거래일 기록](https://www.twse.com.tw/downloads/zh/about/company/factbook/2013/3.01.htm)
- 신용융자 249보고일을 추가했다. FreeSIS 미러의 2013년 248보고일을 기존 전체·코스피·코스닥 값과 대조했다. [FreeSIS 원본 미러](https://github.com/HighRiskLowYield/tscs-korea-tracker/blob/09dad08fce5b48e24d1785ae96b841564924b6ba/kofia_credit_components_daily.csv)
- 2,247종목의 미국 확정 실적 9,958건을 연결했다. 공시 원본 9,971건을 보관했으며 연결할 종목 정보가 없는 세 종목은 감사 기록에 남겼다. [SEC EDGAR XBRL Frames](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)
- 보관 일봉에서 통화와 같은 날짜의 가격 조정 기준을 대조하고 일봉을 보강했다. 2012년 거래일 관측이 하나 이상 있는 일봉은 10,135종목이다. 제공 범위는 종목마다 다르다.

해외 신고가, 유럽 거래대금, 금 선물 리플레이의 2012년 자료는 보류했다. 해외 신고가 산정에 필요한 2011년 비교 구간과 유럽 일부 종목의 2012년 초 일봉을 확보하지 못했다. 동일한 금 선물 연속계약 기준의 2012년 원본도 확인되지 않았다.

2012년 수급 API는 Cloudflare Worker 버전 `01a7e318-5ac4-4f2a-ad7a-a504fc73a25d`에 반영했다. 운영 API에서 연초, 연중, 연말 거래일의 코스피·코스닥 수급과 지수를 확인했다. Pages의 2012년 검증은 `scripts/audit_publication_2012.py`로 실행한다.
