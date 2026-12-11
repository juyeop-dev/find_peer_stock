import { useCallback, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { StockHistoryChart } from "../components/StockHistoryChart";
import { StockInformationPanel } from "../components/StockInformationPanel";
import { DataRefreshStatus } from "../components/DataRefreshStatus";
import { ErrorNotice } from "../components/ErrorNotice";
import { LoadingSpinner } from "../components/LoadingSpinner";
import { RecentFinancialSummary } from "../components/RecentFinancials";
import { formatDateTime } from "../dataClient/formatters";
import { effectiveHistory, formatPercent, formatWon } from "../dataClient/semiconductorMath";
import { stockClassifications } from "../dataClient/semiconductorTypes";
import type { SemiconductorData } from "../dataClient/semiconductorTypes";
import { getSemiconductorData } from "../dataClient/staticStockDataClient";
import { usePollingData } from "../dataClient/usePollingData";
import { calendarReturnLink } from "../dataClient/stockDetailLinks";
import { isNewerQuote } from "../dataClient/liveStockDataClient";
import { useStockQuote } from "../dataClient/useStockQuote";
import type { StockHistory } from "../dataClient/stockHistoryClient";

const METRICS: [string, string][] = [
  ["marketValue", "시가총액"], ["per", "PER"], ["pbr", "PBR"], ["eps", "EPS"],
  ["bps", "BPS"], ["dividendYieldRatio", "배당수익률"],
  ["highPriceOf52Weeks", "52주 최고"], ["lowPriceOf52Weeks", "52주 최저"],
];

export function SemiconductorStockPage() {
  const { ticker = "" } = useParams();
  const [params] = useSearchParams();
  const returnTo = params.get("returnTo") ? calendarReturnLink(params.get("returnTo")) : null;
  const loadData = useCallback((signal: AbortSignal, fromSource = false, current?: SemiconductorData | null) => getSemiconductorData(signal, fromSource, current, [ticker]), [ticker]);
  const { data, error, loading, refreshing, lastCheckedAt, lastSourceAt, refresh } = usePollingData(loadData, 300_000);
  const stock = data?.stocks.find((item) => item.ticker === ticker);
  const live = useStockQuote(stock ? ticker : "", stock?.market);
  const [chartHistory, setChartHistory] = useState<StockHistory>();
  const history = chartHistory?.ticker === ticker ? chartHistory.history : stock ? effectiveHistory(stock) : [];
  const latest = history.at(-1);
  const liveShown = stock && live.quote && isNewerQuote(live.quote, stock.quote);
  const quote = liveShown ? live.quote : stock?.quote;
  const currentPrice = quote?.price ?? latest?.close ?? null;
  const priceLabel = liveShown ? quote?.status === "stale" || live.error ? "최근 확인 가격" : "제공처 최신 가격"
    : quote?.price == null ? "최근 일봉 종가" : "저장 가격";
  const priceTime = quote?.price == null ? latest?.date : quote.provider_time?.replace("T", " ").slice(0, 16);

  return <main className="pageShell semiPage">
    {returnTo ? <div className="semiBreadcrumb"><Link to={returnTo}>← {returnTo.startsWith("/rebounds") ? "일일 반등" : returnTo.startsWith("/turnover") ? "거래대금 캘린더" : returnTo.startsWith("/calendar-history") ? "누적 기록" : "신고가 캘린더"}로 돌아가기</Link></div> : null}
    <div className="semiBreadcrumb"><Link to="/semiconductors">반도체 종목</Link><span>/</span><span>{stock?.name ?? ticker}</span></div>
    <DataRefreshStatus refreshing={refreshing || live.refreshing} lastCheckedAt={lastCheckedAt} lastSourceAt={liveShown ? live.quote?.fetched_at : lastSourceAt} generatedAt={data?.quoted_at} cadence="semiconductor" onRefresh={refresh} />
    {loading && <LoadingSpinner />}{error && <ErrorNotice message={error} />}
    {data && !stock && <ErrorNotice message="반도체 분류에 등록된 종목이 아닙니다." />}
    {stock && <>
      <header className="semiDetailHeader"><div><p className="eyebrow">{stock.major} / {stock.middle} / {stock.minor}</p><h1>{stock.name}</h1>
        <p>{stock.market} · {stock.code} · {stock.ticker}</p></div>
        <div className="semiQuoteHero"><span>{priceLabel}</span><strong>{formatWon(currentPrice)}</strong>
          <b className={(quote?.change_pct ?? 0) >= 0 ? "semiUp" : "semiDown"}>{formatPercent(quote?.change_pct)}</b>
          <small>{priceTime ? `가격 기준 ${priceTime}` : "가격 기준 시각 미제공"}</small></div></header>
      <section className="semiPanel semiMembershipPanel"><div className="semiPanelHeading"><h2>소속 섹터</h2><p>이미지와 기업 사업 자료를 바탕으로 산업 분류와 연관 테마를 함께 표시합니다.</p></div>
        <div className="semiMemberships">{stockClassifications(stock).map((item) => <span key={`${item.major}/${item.middle}/${item.minor}`} className={item.major === "핵심 연관 테마" ? "theme" : ""}>
          <small>{item.major} / {item.middle}</small><strong>{item.minor}</strong></span>)}</div>
      </section>
      {stock.business_summary && <section className="semiPanel semiBusinessPanel"><div className="semiPanelHeading"><h2>반도체 사업</h2></div>
        <p>{stock.business_summary}</p>
        {Boolean(stock.business_sources?.length) && <div className="semiBusinessSources">{stock.business_sources!.map((source) =>
          <a key={source.url} href={source.url} target="_blank" rel="noreferrer">{source.label} ↗</a>)}</div>}
      </section>}
      <div className="semiDetailGrid">
        <StockHistoryChart ticker={stock.ticker} name={stock.name} exchange={stock.market} currency="KRW" history={stock.history} source={data?.history_source} generatedAt={data?.generated_at} refreshKey={lastSourceAt ?? undefined} onHistory={setChartHistory} />
        <section className="semiPanel semiMetricsPanel"><div className="semiPanelHeading"><h2>종목 기본 정보</h2><p>투자 지표는 Naver Finance 제공 값입니다.</p></div>
          <dl>{METRICS.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{stock.metrics[key] || "-"}</dd></div>)}</dl>
        </section>
      </div>
      <section className="semiPanel"><div className="semiPanelHeading"><h2>실적</h2><p>확정 실적만 표시 · 단위: 억원 · 매출/영업이익/당기순이익</p></div>
        <RecentFinancialSummary summary={stock.recent_financials} />
      </section>
      <StockInformationPanel ticker={ticker} exchange={stock.market} refreshKey={lastSourceAt ?? undefined} />
      <section className="semiPanel"><div className="semiPanelHeading"><h2>최근 일별 가격</h2><p>차트 데이터 기준 · 거래일별 종가와 거래량</p></div>
        <div className="semiTableWrap"><table className="semiTable"><thead><tr><th>날짜</th><th>종가</th><th>거래량</th></tr></thead><tbody>
          {[...history].reverse().slice(0, 20).map((point) => <tr key={point.date}><td>{point.date}</td><td className="semiNumber">{formatWon(point.close)}</td><td className="semiNumber">{point.volume?.toLocaleString("ko-KR") ?? "-"}</td></tr>)}
        </tbody></table></div>
      </section>
      <p className="semiFootnote">주가: <a href={`https://finance.yahoo.com/quote/${encodeURIComponent(stock.ticker)}/`} target="_blank" rel="noreferrer">Yahoo Finance</a> 일봉, 누락된 최근 거래일은 <a href={`https://m.stock.naver.com/domestic/stock/${stock.code}/total`} target="_blank" rel="noreferrer">Naver Finance</a> 일봉으로 보완. 현재가 출처 {quote?.source ?? "미확인"} · 가격 조회 {formatDateTime(quote?.fetched_at ?? null)}. 실적 수집 {formatDateTime(data?.financials_updated_at ?? data?.generated_at ?? null)}. 수익률 계산에는 분할·배당 조정 종가를 사용합니다. 산업 구조와 연관 테마 분류는 제공 이미지 및 기업 공식 사업 자료 기준입니다.</p>
    </>}
  </main>;
}
