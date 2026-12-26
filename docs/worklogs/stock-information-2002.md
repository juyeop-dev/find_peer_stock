# 2002년 시장 자료

거래일 수는 시장별로 집계했다. 거래대금은 거래일별 상위 30종목이며, 종목 수는 해당 연도에 일봉이 하나 이상 있는 종목의 수다.

| 시장 | 거래일 | 신고가 | 거래대금 | 일봉 보유 종목 |
| --- | ---: | ---: | ---: | ---: |
| 한국 | 244 | 2,021 | 7,320 | 163 |
| 미국 | 252 | 8,152 | 7,560 | 1,575 |
| 일본 | 246 | 2,210 | 7,380 | 1,845 |
| 중국 | 237 | 198 | 7,110 | 525 |
| 대만 | 248 | 2,432 | 7,440 | 70 |
| 유럽 | 256 | 1,982 | 7,680 | 113 |
| 합계 | 1,483 | 16,995 | 44,490 | 4,291 |

## 원본과 한계

- 삼성전자는 KRX 종가를 50으로 나누고 같은 날의 배당 조정 비율을 사용했다. SK하이닉스는 [현대전자 시기](https://m.mk.co.kr/amp/2500799)를 포함하며 [2003년 4월 14일 감자](https://www.khan.co.kr/article/200304140050291) 전 가격에 21을 곱했다. 2003년 3월 27일부터 4월 13일까지 거래 정지 기간은 일봉에서 제외했다. TSMC는 [TWSE 일별 종가](https://www.twse.com.tw/zh/trading/historical/stock-day-avg.html)에 [주식배당 이력](https://investor.tsmc.com/english/dividends)을 적용하고 2004년 2월 11일 이후 기존 가격과 대조했다. [종목별 대조 내역](../../data/information-audit/2002/exchange-verification.json)을 보관했다.

- [한국 시세](https://github.com/psb5331/marcap_from_FinanceData/blob/62782d544c1e0e4fefb64b8a251777d65b3aa588/data/marcap-2002.csv.gz)의 코드와 회사명을 [2011년 KRX 시장 구분](https://github.com/FinanceData/marcap/blob/eeed0817d1478597b738a3a6149c170ec7e3f4cb/data/marcap-2011.parquet)과 대조했다. 시장 미확인 230,101행과 원본 검사 미통과 488행을 제외하고 179,931행을 사용했다. 상장폐지와 사명 변경으로 일부 종목이 빠질 수 있다. 반등과 현재 분류 기준 섹터 자료는 각각 244일이다. 한국 신고가는 네이버 수정 일봉과 대조했으며 일별 최저 일치율은 99.45%다.
- 대만은 검증된 종가와 거래량으로 거래대금을 추산했다. 일봉이 부족했던 4거래일은 [FinMind](https://finmindtrade.com/analysis/#/data/api)의 종목별 거래대금과 전후 거래일 가격을 확인해 순위를 계산했다. 일본 3거래일은 [일본거래소 일일 시세표](https://www.jpx.co.jp/markets/statistics-equities/daily/)로 보완했다. [날짜와 원본 해시](../../data/information-audit/2002/supplemental.json)를 함께 저장했다.
- 미국·일본·중국·유럽은 종가와 거래량으로 거래대금을 추산했다. 유럽은 ECB 환율을 우선 적용했다. 해외 신고가는 Yahoo Finance와 TradingView 일봉을 월별 또는 분기별 고가와 비교했다. 가격 기준을 확인하지 못해 제외한 종목은 미국 124개, 일본 446개, 중국 895개, 대만 73개다. 유럽 399종목은 통화가 같고 종가 대조가 40일 이상이며 일치율이 98% 이상인 일봉으로 기간을 연장했다. 검증된 종목으로 한정해 시장 전체의 모든 거래를 포함하지는 않는다.
- [국내 지수](https://stock.naver.com/market/stock/kr/trend/foreigner)는 양 시장 244일을 Worker의 응답과 대조했다. 양 시장의 수급 원본이 2005년 1월 3일에 시작한다. 이 해는 지수만 제공하고 매수·매도·순매수 금액은 미제공으로 표시한다. [신용잔고](https://github.com/HighRiskLowYield/tscs-korea-tracker/blob/09dad08fce5b48e24d1785ae96b841564924b6ba/kofia_credit_components_daily.csv)는 271보고일이며 다음 연도와 겹치는 금액을 모두 대조했다. 신용잔고 보고일에는 주말 26일도 포함된다. 원본의 코스닥 잔고가 0인 97일은 실제 거래 여부를 판단할 근거가 충분하지 않아 원본 그대로 보존했다.
- 리플레이는 코스피 244일과 금 선물 250일이다. [금 선물](https://finance.yahoo.com/quote/GC%3DF/history/)의 시가·고가·저가·종가 검사를 통과하지 못한 11일은 제외했다.
- [SEC XBRL](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)에서 회계기간 종료일 기준 실적 18건을 확인하고 종목 정보와 연결되는 18건을 수록했다.  미공시 분기는 추정하지 않았다.

[연도별 검증 결과](../../data/information-audit/2002/verification.json)와 [원본별 자료](../../data/information-audit/2002)에 거래일·해시·누락 내역을 저장했다. 공개 파일에서 일봉 1,027,844건을 확인했다. 2004년 이후의 시세·실적·수급·신용잔고·리플레이·유럽 휴장일은 기준 커밋 `2fad2f60fc84b69d7099b3be2097aa6b9711234b`과 대조했다.
