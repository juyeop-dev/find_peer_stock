# 2004년 시장 자료

거래일 수는 시장별로 집계했다. 거래대금은 거래일별 상위 30종목이며, 종목 수는 해당 연도에 일봉이 하나 이상 있는 종목의 수다.

| 시장 | 거래일 | 신고가 | 거래대금 | 일봉 보유 종목 |
| --- | ---: | ---: | ---: | ---: |
| 한국 | 249 | 2,071 | 7,470 | 183 |
| 미국 | 252 | 17,229 | 7,560 | 1,704 |
| 일본 | 246 | 12,376 | 7,380 | 2,046 |
| 중국 | 243 | 1,767 | 7,290 | 576 |
| 대만 | 250 | 2,884 | 7,500 | 74 |
| 유럽 | 259 | 5,566 | 7,770 | 155 |
| 합계 | 1,499 | 41,893 | 44,970 | 4,738 |

## 원본과 한계

- 삼성전자와 SK하이닉스는 KRX 종가에 기존 분할 기준을 적용하고 배당 조정 비율은 같은 날짜의 일봉에서 가져왔다. TSMC는 [주식배당 이력](https://investor.tsmc.com/english/dividends)을 적용한 TWSE 종가를 사용했다. 1월 2일~2월 10일은 주식배당 전 같은 가격 기준을 대조한 Yahoo Finance 종가로 연결했다. [종목별 대조 내역](../../data/information-audit/2004/exchange-verification.json)을 보관했다.

- [한국 시세](https://github.com/psb5331/marcap_from_FinanceData/blob/62782d544c1e0e4fefb64b8a251777d65b3aa588/data/marcap-2004.csv.gz)의 코드와 회사명을 [2011년 KRX 시장 구분](https://github.com/FinanceData/marcap/blob/eeed0817d1478597b738a3a6149c170ec7e3f4cb/data/marcap-2011.parquet)과 대조했다. 시장 미확인 214,657행과 원본 검사 미통과 498행을 제외하고 218,969행을 사용했다. 상장폐지와 사명 변경으로 일부 종목이 빠질 수 있다. 반등과 현재 분류 기준 섹터 자료는 각각 249일이다. 한국 신고가는 네이버 수정 일봉과 대조했으며 일별 최저 일치율은 98.85%다.
- [TWSE](https://www.twse.com.tw/zh/report-index.html)와 [TPEx](https://www.tpex.org.tw/zh-tw/mainboard/trading/info/pricing.html)의 거래대금 원본을 사용했다. 대만거래소는 2월 11일부터 일별 거래대금을 제공한다. 그 이전 22일은 확인한 상장 종목의 종가와 거래량으로 추산하고 TPEx는 거래소 원본 금액을 사용했다. TPEx 원본의 종목명이 손상된 11종목은 같은 해 다른 두 거래일의 이름과 코드를 확인했다.
- 미국·일본·중국·유럽은 종가와 거래량으로 거래대금을 추산했다. 유럽은 ECB 환율을 우선 적용했다. 해외 신고가는 Yahoo Finance와 TradingView 일봉을 월별 또는 분기별 고가와 비교했다. 가격 기준을 확인하지 못해 제외한 종목은 미국 87개, 일본 448개, 중국 409개, 대만 28개다. 유럽 418종목은 통화가 같고 종가 대조가 40일 이상이며 일치율이 98% 이상인 일봉으로 기간을 연장했다. 검증된 종목으로 한정해 시장 전체의 모든 거래를 포함하지는 않는다.
- [국내 지수](https://stock.naver.com/market/stock/kr/trend/foreigner)는 양 시장 249일을 Worker의 응답과 대조했다. 양 시장의 수급 원본이 2005년 1월 3일에 시작한다. 이 해는 지수만 제공하고 매수·매도·순매수 금액은 미제공으로 표시한다. [신용잔고](https://github.com/HighRiskLowYield/tscs-korea-tracker/blob/09dad08fce5b48e24d1785ae96b841564924b6ba/kofia_credit_components_daily.csv)는 250보고일이며 다음 연도와 겹치는 금액을 모두 대조했다.
- 리플레이는 코스피 249일과 금 선물 161일이다. [금 선물](https://finance.yahoo.com/quote/GC%3DF/history/)의 시가·고가·저가·종가 검사를 통과하지 못한 101일은 제외했다.
- [SEC XBRL](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)에서 회계기간 종료일 기준 실적 26건을 확인하고 종목 정보와 연결되는 25건을 수록했다. PHIO는 연결할 종목 정보가 없어 제외했다. 미공시 분기는 추정하지 않았다.

[연도별 검증 결과](../../data/information-audit/2004/verification.json)와 [원본별 자료](../../data/information-audit/2004)에 거래일·해시·누락 내역을 저장했다. 공개 파일에서 일봉 1,137,214건을 확인했다. 2007년 이후의 시세·실적·수급·신용잔고·리플레이·유럽 휴장일은 기준 커밋 `16e2c242bcf5fe9e957200c32be059f6719bab23`과 대조했다.
