import { useCallback, useEffect, useMemo, useState } from "react";
import { StockChartWorkspace } from "./StockChartWorkspace";
import { StockChartTabs } from "./StockChartTabs";
import { ErrorNotice } from "./ErrorNotice";
import { LoadingSpinner } from "./LoadingSpinner";
import { usePollingData } from "../dataClient/usePollingData";
import { STOCK_HISTORY_POLL_MS, availableChartPeriods, chartPeriodLabel, chartStart, getStockHistory, historyRange, yearCovered } from "../dataClient/stockHistoryClient";
import type { ChartPeriod, StockHistory } from "../dataClient/stockHistoryClient";
import type { SemiconductorPrice } from "../dataClient/semiconductorTypes";
import { formatPercent } from "../dataClient/semiconductorMath";
import { finalStockSession } from "../../../shared/verified-stock-history.mjs";

interface Props {
  ticker: string; name: string; exchange?: string; currency?: string; history?: SemiconductorPrice[];
  source?: string; generatedAt?: string; refreshKey?: string;
  onHistory?: (history: StockHistory) => void;
}
export function StockHistoryChart(props: Props) {
  return <StockChartTabs key={props.ticker} ticker={props.ticker} name={props.name} exchange={props.exchange}><ArchivedStockHistoryChart {...props} /></StockChartTabs>;
}
function ArchivedStockHistoryChart({ ticker, name, exchange, currency, history, source, generatedAt, refreshKey, onHistory }: Props) {
  const [selectedPeriod, setPeriod] = useState<ChartPeriod>("1y");
  const [cached, setCached] = useState<StockHistory>();
  const [showArchive, setShowArchive] = useState(false);
  useEffect(() => { setPeriod("1y"); }, [ticker]);
  const initial = useMemo<StockHistory | undefined>(() => history?.length ? ({ ticker, currency: currency ?? "KRW", source: source ?? "일별 가격 원본", fetched_at: generatedAt, history }) : undefined,
    [ticker, currency, source, generatedAt, history]);
  const load = useCallback((signal: AbortSignal, fromSource = false) => getStockHistory(ticker, exchange, signal, fromSource, initial, setCached), [ticker, exchange, initial, refreshKey]);
  const { data, loading, refreshing, error, refresh } = usePollingData(load, STOCK_HISTORY_POLL_MS);
  const shown = data?.ticker.toUpperCase() === ticker.toUpperCase() ? data : cached?.ticker.toUpperCase() === ticker.toUpperCase() ? cached : initial;
  useEffect(() => { if (shown) onHistory?.(shown); }, [shown, onHistory]);
  const displayed = (showArchive && shown?.unmerged_archive) || shown;
  const daily = displayed?.history ?? [];
  const periods = availableChartPeriods(daily);
  const period = periods.includes(selectedPeriod) ? selectedPeriod : periods.includes("1y") ? "1y" : "all";
  const points = historyRange(daily, period);
  const latest = daily.at(-1);
  const rangeLabel = period === "all" ? (daily.length ? `${daily[0].date}부터` : "전체 기간") : typeof period === "number" ? `최근 ${period}일` : `${chartPeriodLabel(period, daily)}부터`;
  const returnLabel = period === "all" ? "전체 기간" : typeof period === "number" ? `${period}일` : `${period.slice(0, -1)}년`;
  const endOfTrading = finalStockSession(ticker);
  const oldHistory = Boolean(latest && Date.now() - Date.parse(`${latest.date}T23:59:59Z`) >= 7 * 86400000);
  const covered = yearCovered(daily);
  const shortListing = Boolean(shown?.first_trade_date && latest && shown.first_trade_date > chartStart(latest.date, "1y"));
  const startCovered = latest && points[0] && (period === "all" || points[0].date <= chartStart(latest.date, period));
  const gain = startCovered && points[0].adjusted_close > 0 ? (points.at(-1)!.adjusted_close / points[0].adjusted_close - 1) * 100 : null;
  return <section className="semiPanel semiChartPanel stockHistoryChart">
    <div className="semiPanelHeading semiHeadingSplit"><div><h2>주가 차트</h2><p>{rangeLabel} · 일별 종가{latest ? ` · 최신 일봉 ${latest.date}` : ""}</p></div>
      <div className="semiPeriodTabs" aria-label="주가 차트 기간">{periods.map(value => <button key={value} type="button" className={period === value ? "active" : ""} onClick={() => setPeriod(value)}>{chartPeriodLabel(value, daily)}</button>)}</div>
    </div>
    {loading && !daily.length ? <LoadingSpinner /> : null}
    {error ? <ErrorNotice message={error} /> : null}
    {data?.warning ? <p className="semiFootnote" role="status">{data.warning}</p> : null}
    {shown?.unmerged_archive ? <button type="button" className="semiTextButton" aria-pressed={showArchive} onClick={() => setShowArchive(value => !value)}>{showArchive ? "최신 일봉 보기" : "저장 이력 보기"}</button> : null}
    {displayed?.source.includes("Cboe One") ? <p className="semiFootnote" role="status">미국 Cboe One의 대체 거래 자료입니다. 주 거래소의 종가와 다를 수 있습니다.</p> : null}
    {endOfTrading ? <p className="semiFootnote" role="status">거래 종료 · 마지막 정규장 {endOfTrading}</p>
      : oldHistory ? <p className="semiFootnote" role="status">제공처의 최근 일봉은 {latest!.date}입니다. 이후 제공되지 않은 가격은 채우지 않습니다.</p> : null}
    {daily.length > 0 && !covered ? <p className="semiFootnote" role="status">{shortListing ? `제공 이력은 1년 미만입니다. 최초 거래일: ${shown?.first_trade_date}` : "최근 1년 전체 이력이 부족합니다. 제공처에서 확인된 날짜만 표시합니다."}</p> : null}
    <StockChartWorkspace key={ticker} ticker={ticker} name={name} currency={displayed?.currency ?? currency ?? ""} history={daily} points={points} period={period} />
    <div className="semiReturnSummary"><span>기본 종목 · {returnLabel} 수익률</span><strong className={(gain ?? 0) >= 0 ? "semiUp" : "semiDown"}>{formatPercent(gain)}</strong></div>
    {points.length ? <p className="semiFootnote">기본 종목 단독 이력: {points[0].date} ~ {points.at(-1)!.date} · {points.length}개 거래일 · {displayed?.source ?? source} · {displayed?.return_basis === "close" ? "종가 기준 수익률에 배당 조정을 반영하지 않습니다." : "조정 종가가 제공되면 수익률에 반영합니다."}</p> : null}
    <button type="button" className="semiTextButton" disabled={refreshing} onClick={refresh}>{refreshing ? "일봉 조회 중…" : "일봉 다시 조회"}</button>
  </section>;
}
