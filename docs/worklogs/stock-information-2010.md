# 2010년 데이터 확장

신고가와 거래대금의 거래일을 각 시장의 달력과 대조했다.

| 시장 | 거래일 |
| --- | ---: |
| 한국 | 251 |
| 미국 | 252 |
| 일본 | 245 |
| 중국 | 242 |
| 대만 | 251 |
| 유럽 | 258 |

- 국내 2010년 원본은 489,223행이다. 2011년 KRX 원본과 종목 코드·이름을 대조해 시장 구분이 일치한 462,798행을 사용했다. 거래대금은 KRX 일별 확정 금액이다. 섹터는 현재 업종 분류와 연결된 종목을 포함한다. 국내 신고가는 해당 날짜에 실제 거래가 확인된 종목을 네이버 수정 일봉과 대조했다. [2010년 원본 사본](https://github.com/psb5331/marcap_from_FinanceData/blob/62782d544c1e0e4fefb64b8a251777d65b3aa588/data/marcap-2010.csv.gz) · [2011년 KRX 원본](https://github.com/FinanceData/marcap/blob/eeed0817d1478597b738a3a6149c170ec7e3f4cb/data/marcap-2011.parquet)
- 해외 거래대금은 확보한 일봉의 종가와 거래량을 곱한 추정치다. 일본 7월 20일과 9월 15일은 도쿄증권거래소 일보에서 일별 시가·고가·저가·종가와 입회외 거래를 제외한 수량을 교차 검증했다. 대만 2월 6일 토요일 개장과 3월 22일·6월 28일의 거래대금은 TWSE·TPEx의 확정 거래 금액을 사용했다. 신고가는 수정 일봉과 월봉이 일치한 종목 범위다. 유럽은 ECB·연준의 당일 환율로 환산했다. [JPX 일보](https://www.jpx.co.jp/markets/statistics-equities/daily/03/1981-2010.html) · [TWSE 2010 연차보고서](https://www.twse.com.tw/downloads/en/about/company/annual/2010/P6.pdf) · [상하이거래소 휴장 기록](https://english.sse.com.cn/news/newsrelease/c/4947081.shtml) · [ECB 환율](https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.xml)
- 코스피·코스닥 수급과 지수는 251거래일, 신용잔고는 252보고일을 대조했다. 코스피 리플레이는 251일이다. 금 선물은 인접 연도와 가격 기준을 대조한 뒤 일봉 247개를 반영했다. 공급처에서 시가·고가·저가·종가 범위가 맞지 않은 행은 검증 기록에 담았다. [Npay 증권 수급](https://stock.naver.com/market/stock/kr/trend/foreigner) · [FreeSIS 원본 사본](https://github.com/HighRiskLowYield/tscs-korea-tracker/blob/09dad08fce5b48e24d1785ae96b841564924b6ba/kofia_credit_components_daily.csv) · [금 선물](https://finance.yahoo.com/quote/GC%3DF/history/)
- SEC에 공시된 확정 실적 중 상장 종목과 재무 스냅샷을 연결한 2,026종목의 7,424건을 반영했다. 기간·통화·공시 식별자가 같은 항목만 묶었다. [SEC EDGAR API](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)
- 삼성전자·SK하이닉스 각 251일, 애플 252일, 도요타 245일, TSMC 251일의 일봉을 확인했다. TSMC 7월 1일 종가는 대만거래소 월별·일별 원본이 일치한 60.00 TWD를 사용했다. [TWSE 7월 1일 원본](https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=20100701&type=ALLBUT0999&response=json)
- 원본 묶음에서 2010년 일봉 관측값 1,710,364개를 확인했다. 25,168종목의 2011년 이후 일봉과 25,165종목의 2011년 이후 실적은 기준 커밋과 일치한다.

원본 체크섬, 날짜별 대조 결과, 자료를 확인할 수 있었던 종목 수는 `data/information-audit/2010`에 있다.
