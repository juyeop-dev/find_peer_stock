# 2009년 시장 자료

신고가와 거래대금은 각 시장의 거래일과 대조했다. 같은 날짜에 여러 시장이 개장하면 시장별로 한 번씩 집계했다. 신고가는 확인한 종목 범위의 52주 또는 제공 이력 최고가다. 거래대금은 거래일별 상위 30종목을 수록했다.

| 시장 | 거래일 | 신고가 건수 | 거래대금 건수 |
| --- | ---: | ---: | ---: |
| 한국 | 253 | 3,881 | 7,590 |
| 미국 | 252 | 7,386 | 7,560 |
| 일본 | 243 | 3,089 | 7,290 |
| 중국 | 244 | 12,180 | 7,320 |
| 대만 | 251 | 6,916 | 7,530 |
| 유럽 | 257 | 5,128 | 7,710 |
| 합계 | 1,500 | 38,580 | 45,000 |

## 자료의 범위와 한계

- [2009년 국내 일별 원본](https://github.com/psb5331/marcap_from_FinanceData/blob/62782d544c1e0e4fefb64b8a251777d65b3aa588/data/marcap-2009.csv.gz) 495,858행 중 [2011년 KRX 자료](https://github.com/FinanceData/marcap/blob/eeed0817d1478597b738a3a6149c170ec7e3f4cb/data/marcap-2011.parquet)와 종목 코드·이름을 대조해 413,636행을 사용했다. 시장 구분이 불확실한 82,114행과 원본 수치 검증을 통과하지 못한 108행은 제외했다. 상장폐지·사명 변경·시장 이전 종목 등은 누락되거나 당시 시장과 다를 수 있다.
- 국내 거래대금은 확인된 종목의 일별 확정 금액이다. 반등은 날짜별로 확인한 보통주 전체를 집계했고 하루 최소 1,413개였다. 섹터는 현재 분류와 연결한 범위다. 신고가는 당시 거래 기록을 [네이버 수정 일봉](https://finance.naver.com/)과 대조했다.
- [대만거래소](https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=20090110&type=ALLBUT0999&response=json)와 [TPEx](https://www.tpex.org.tw/www/en-us/afterTrading/dailyQuotes?date=2009/01/10&id=&response=json) 일보 502개에서 251거래일의 거래대금을 확인했다. 1월 10일·17일과 6월 6일은 토요일 개장일이다. 4월 1일을 포함한 네 날짜의 일봉은 양옆 거래일의 가격 기준을 대조해 보완했다. 1월 16일 가격 범위 오류는 당일 종가와 전후 거래일의 조정 비율을 확인한 경우에만 거래소 자료로 보완했다.
- 미국·일본·중국·유럽 거래대금은 종가와 거래량을 곱한 추정치다. 일본 9월 1일에는 [도쿄증권거래소 일보](https://www.jpx.co.jp/markets/statistics-equities/daily/03/1981-2010.html)와 [일별 시세 사본](https://stock-databox.net/y090901.zip)의 가격·거래량을 대조했다. 중국 휴장일은 [상하이거래소 공지](https://www.sse.com.cn/aboutus/mediacenter/hotandd/c/c_20150912_3988267.shtml)와 대조했다. 유럽은 [ECB](https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.xml)와 [연준 H.10](https://fred.stlouisfed.org/series/DEXUSUK)의 당일 환율로 환산했다. 해외 신고가는 Yahoo Finance와 TradingView에서 종목별 일봉과 월·분기 고가를 검증한 범위다.
- [Npay 증권](https://stock.naver.com/market/stock/kr/trend/foreigner) 코스피·코스닥 수급과 지수 253거래일을 로컬 Worker에서 원본 응답 16개와 대조했다. [FreeSIS 자료 사본](https://github.com/HighRiskLowYield/tscs-korea-tracker/blob/09dad08fce5b48e24d1785ae96b841564924b6ba/kofia_credit_components_daily.csv)의 신용잔고 254보고일을 반영했다. 리플레이는 코스피 253일과 [금 선물](https://finance.yahoo.com/quote/GC%3DF/history/) 243일이다. 금 선물 시가·고가·저가·종가 검사를 통과하지 못한 9개 행은 검증 기록에 남겼다.
- [SEC XBRL](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)에서 2009년에 종료한 회계기간의 확정 실적 3,692건을 확보했다. 기존 종목 정보가 없는 3개 티커의 5건을 제외하고 1,568종목 3,687건을 연결했다. 공시되지 않은 분기는 추정하지 않았다.

## 검증

원본 체크섬과 거래일별 검증 기록은 [2009년 검증 폴더](../../data/information-audit/2009)에 있다. 비교 기준 커밋은 `0dc8d288e7b51533f8d145a14ef530963bb4690c`다.

2009년 일봉 관측값 1,611,132개를 확인했다. 기준 커밋과 비교해 2010년 이후 종목 일봉 25,168종목, 실적 25,165종목, 수급·신용잔고·리플레이·유럽 휴장 기록이 보존됐음을 확인했다.

삼성전자와 SK하이닉스 각 253일, 애플 252일, 도요타 243일, TSMC 251일의 일봉이 시장 달력과 일치했다. TSMC는 7월 15일 조정 비율 1.005를 적용한 거래소 종가와 251일 모두 대조했다.

로컬 빌드를 대상으로 `python scripts/audit_publication_2012.py --year 2009 --public frontend/dist/data`와 같은 명령의 2010년 검사를 통과했다.

로컬 빌드에서 Python 308개, API 33개, 프런트엔드 79개 테스트와 TypeScript 검사를 통과했다. 압축 후 JSON 11개 경로를 확인하고 Chromium에서 수급·신용잔고·대만 토요일 거래대금·신고가·반등·섹터·애플 실적과 삼성전자·애플 차트를 확인했다. 2009년 일봉 1,611,132개에는 이번에 확장한 6,695종목과 기존 자료에 이미 2009년 관측값이 있던 종목이 포함된다.
