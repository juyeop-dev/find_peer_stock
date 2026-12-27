# 1998년 주식 자료

6개 시장의 거래일을 합산하면 1,564일이다. 종목별 일봉 427,961건과 [SEC 공시](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)에서 재확인한 회계기간 종료 기준 실적 5건을 수록했다. 2001년 이후 기존 일봉과 실적은 종목별로 대조했다.

| 시장 | 거래일 | 신고가 | 거래대금 순위 |
|---|---:|---:|---:|
| 한국 | 292 | 621 | 8,760 |
| 미국 | 252 | 8,641 | 7,560 |
| 일본 | 247 | 249 | 7,410 |
| 중국 | 246 | 2,449 | 7,380 |
| 대만 | 271 | 299 | 8,130 |
| 유럽 | 256 | 64 | 7,680 |

## 수록 기준과 한계

- 시세와 종목 연결이 확인된 범위에서 거래대금 상위 30개를 선정했다. 현재 분류와 이후 상장 목록을 참고하므로 과거 시장 전체의 순위와 다를 수 있다.
- [국내 시세 원본](https://github.com/psb5331/marcap_from_FinanceData/blob/62782d544c1e0e4fefb64b8a251777d65b3aa588/data/marcap-1998.csv.gz)과 2011년 시장 구분을 종목 코드·이름으로 연결했다. 현대전자와 하이닉스는 종목 코드와 변경상장 기록을 참고했다. 거래대금·반등·섹터는 당시 시세 기준이다. 신고가는 네이버 수정주가를 확인한 범위이며 일별 최소 262종목, 비교 대상의 최소 96.2%다.
- [대만 FinMind](https://finmindtrade.com/analysis/#/data/api)의 거래대금이 확인된 상장 종목은 일별 196~209개다. [일본 96ut](https://96ut.com/stock/jikei.php?code=7203&year=1998)는 2001년 주요 거래 종목 등을 기준으로 일별 132~144개를 확인했다. 일본과 대만의 신고가는 52주 안에 일봉이 210개 이상 있는 종목의 원주가 기준이다. 큰 가격 단절은 제외했으나 증자·분할 등의 영향을 받을 수 있다.
- 미국·중국·일본·유럽 거래대금은 종가와 거래량으로 추산했다. 유럽은 ECB 및 연준 등의 환율로 달러 환산했고, 그중 9일은 일부 통화에 직전 공시 환율을 사용했다. 미국·중국·유럽 신고가는 Yahoo Finance 또는 TradingView의 일봉과 월·분기별 고가를 대조했다.
- 국내 토요일 거래는 거래량이 확인된 날짜만 포함했다. [대만 거래소 월별 거래 통계](https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK?date=19980101&response=json)로 대만의 거래일을 확인했다.
- 12월 31일은 [영란은행의 유로 전환 일정표 27쪽](https://www.bankofengland.co.uk/-/media/boe/files/archive/practical-issues-arising-from-the-introduction-of-the-euro/september-1998.pdf#page=27)에 따라 런던 신규 거래가 없어 유럽 휴장으로 처리했다. 유로 단위로 소급 표시된 주가에는 [독일 연방은행의 마르크 환율](https://frankfurter.dev/providers/bbk/)과 유로당 1.95583마르크 고정환산율을 적용했다.
- 삼성전자 일봉은 1999년까지 네이버 수정주가에 2000년 초의 조정 비율을 연결했다. 이 구간의 현금배당을 개별적으로 재현하지 않았다. 2000년은 KRX 종가와 분할 비율을 적용했다. 현대전자는 [2003년 감자](https://www.khan.co.kr/article/200304140050291)를 반영했다. TSMC는 [주식배당](https://investor.tsmc.com/english/dividends), 도요타는 분할을 반영해 인접 시세와 대조했다. [주요 종목의 가격 기준](../../data/information-audit/1998/exchange-verification.json)
- [국내 지수](https://stock.naver.com/market/stock/kr/trend/foreigner)는 코스피·코스닥 292거래일을 확인했다. 투자자별 매매금액 원본은 2005년 1월 3일부터다. [신용잔고](https://github.com/HighRiskLowYield/tscs-korea-tracker/blob/09dad08fce5b48e24d1785ae96b841564924b6ba/kofia_credit_components_daily.csv)는 1998-07-01부터 147보고일이며 전 항목이 0인 17행을 제외했다. 코스닥만 0인 경우는 원본을 유지했다.
- 리플레이는 코스피 292일, 금 선물 0일이다. 금 선물의 첫 원본은 2000년 8월 30일이다.

[검증 결과](../../data/information-audit/1998/verification.json) · [원본 대조 자료](../../data/information-audit/1998)
