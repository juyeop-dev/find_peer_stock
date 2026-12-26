# 2006년 시장 자료

거래일 수는 시장별로 집계했다. 거래대금은 거래일별 상위 30종목이며, 종목 수는 해당 연도에 일봉이 하나 이상 있는 종목의 수다.

| 시장 | 거래일 | 신고가 | 거래대금 | 일봉 보유 종목 |
| --- | ---: | ---: | ---: | ---: |
| 한국 | 247 | 2,163 | 7,410 | 207 |
| 미국 | 251 | 15,846 | 7,530 | 1,883 |
| 일본 | 248 | 7,031 | 7,440 | 2,306 |
| 중국 | 241 | 9,754 | 7,230 | 627 |
| 대만 | 248 | 4,157 | 7,440 | 77 |
| 유럽 | 255 | 7,015 | 7,650 | 262 |
| 합계 | 1,490 | 45,966 | 44,700 | 5,362 |

## 원본과 한계

- 삼성전자와 SK하이닉스는 KRX 종가에 기존 분할 기준을 적용하고 배당 조정 비율은 같은 날짜의 일봉에서 가져왔다. TSMC는 [주식배당 이력](https://investor.tsmc.com/english/dividends)을 적용한 TWSE 종가를 사용했다.  [종목별 대조 내역](../../data/information-audit/2006/exchange-verification.json)을 보관했다.

- [한국 시세](https://github.com/psb5331/marcap_from_FinanceData/blob/62782d544c1e0e4fefb64b8a251777d65b3aa588/data/marcap-2006.csv.gz)의 코드와 회사명을 [2011년 KRX 시장 구분](https://github.com/FinanceData/marcap/blob/eeed0817d1478597b738a3a6149c170ec7e3f4cb/data/marcap-2011.parquet)과 대조했다. 시장 미확인 179,899행과 원본 검사 미통과 496행을 제외하고 268,958행을 사용했다. 상장폐지와 사명 변경으로 일부 종목이 빠질 수 있다. 반등과 현재 분류 기준 섹터 자료는 각각 247일이다. 한국 신고가는 네이버 수정 일봉과 대조했으며 일별 최저 일치율은 99.75%다.
- [TWSE](https://www.twse.com.tw/zh/report-index.html)와 [TPEx](https://www.tpex.org.tw/zh-tw/mainboard/trading/info/pricing.html)의 거래대금 원본을 사용했다. 두 시장의 일별 원본을 합쳐 순위를 계산했다.
- 미국·일본·중국·유럽은 종가와 거래량으로 거래대금을 추산했다. 유럽은 ECB 환율을 우선 적용했다. 해외 신고가는 Yahoo Finance와 TradingView 일봉을 월별 또는 분기별 고가와 비교했다. 가격 기준을 확인하지 못해 제외한 종목은 미국 131개, 일본 373개, 중국 406개, 대만 36개다. 유럽 442종목은 통화가 같고 종가 대조가 40일 이상이며 일치율이 98% 이상인 일봉으로 기간을 연장했다. 검증된 종목으로 한정해 시장 전체의 모든 거래를 포함하지는 않는다.
- [국내 지수](https://stock.naver.com/market/stock/kr/trend/foreigner)는 양 시장 247일을 Worker의 응답과 대조했다. 같은 날의 양 시장 투자자별 수급 247일도 확인했다. [신용잔고](https://github.com/HighRiskLowYield/tscs-korea-tracker/blob/09dad08fce5b48e24d1785ae96b841564924b6ba/kofia_credit_components_daily.csv)는 248보고일이며 다음 연도와 겹치는 금액을 모두 대조했다.
- 리플레이는 코스피 247일과 금 선물 166일이다. [금 선물](https://finance.yahoo.com/quote/GC%3DF/history/)의 시가·고가·저가·종가 검사를 통과하지 못한 94일은 제외했다.
- [SEC XBRL](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)에서 회계기간 종료일 기준 실적 43건을 확인하고 종목 정보와 연결되는 42건을 수록했다. PHIO는 연결할 종목 정보가 없어 제외했다. 미공시 분기는 추정하지 않았다.

[연도별 검증 결과](../../data/information-audit/2006/verification.json)와 [원본별 자료](../../data/information-audit/2006)에 거래일·해시·누락 내역을 저장했다. 공개 파일에서 일봉 1,264,452건을 확인했다. 2007년 이후의 시세·실적·수급·신용잔고·리플레이·유럽 휴장일은 기준 커밋 `16e2c242bcf5fe9e957200c32be059f6719bab23`과 대조했다.
