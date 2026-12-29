import { useCallback, useEffect, useMemo, useState } from "react";
import { getStockInformation } from "../dataClient/stockInformationClient";
import type { StockStatement } from "../dataClient/stockInformationClient";
import { usePollingData } from "../dataClient/usePollingData";
import { ErrorNotice } from "./ErrorNotice";
import { formatDateTime, formatMarketCap } from "../dataClient/formatters";
import { getPublishedStockHistory } from "../dataClient/stockHistoryClient";
import type { StockHistory } from "../dataClient/stockHistoryClient";
import { margin, periodIndicators } from "../dataClient/periodIndicators";

const percent = (v: number | null) => v == null ? "—" : `${v.toFixed(2)}%`;
const amount = (value?: number | null) => value == null ? "—" : new Intl.NumberFormat("ko-KR", {maximumFractionDigits: 2, notation: "compact"}).format(value);
const priceText = (value: number) => new Intl.NumberFormat("ko-KR", {maximumFractionDigits: Math.abs(value) < 0.01 ? 8 : Math.abs(value) < 1 ? 4 : 2}).format(value);
const metricText = (key: string, value: number | null | undefined) => value == null ? "—" : key === "per" || key === "pbr" || key === "dividend_yield"
  ? `${new Intl.NumberFormat("ko-KR", {minimumFractionDigits: 2, maximumFractionDigits: 2}).format(value)}${key === "dividend_yield" ? "%" : "배"}` : priceText(value);
const labels = {annual: "연간", quarterly: "분기", semiannual: "반기"};
function StatementTable({rows}: {rows: StockStatement[]}) {
  const fields = (["eps", "bps", "per"] as const).filter(k => rows.some(row => row[k] != null));
  return <div className="semiTableWrap periodTable"><table className="semiTable" aria-label="기간별 발표 실적"><thead><tr>
    <th>회계기간 종료일</th><th>구분</th><th>통화</th>
    {["매출", "영업이익", "순이익", "영업이익률", "순이익률", ...fields.map(k => k.toUpperCase())].map(name =>
      <th className="semiNumber" key={name}>{name}</th>)}<th>자료원</th></tr></thead><tbody>
    {[...rows].reverse().map(row => <tr key={`${row.type}:${row.period_end}:${row.currency}`}>
      <th scope="row">{row.period_end}</th><td>{labels[row.type]}</td><td>{row.currency}</td>
      {[row.revenue, row.operating_income, row.net_income].map((v, i) => <td key={i} className="semiNumber">{amount(v)}</td>)}
      {[row.operating_income, row.net_income].map((v, i) => <td key={i} className="semiNumber">{percent(margin(v, row.revenue))}</td>)}
      {fields.map(k => <td key={k} className="semiNumber">{metricText(k, row[k])}</td>)}
      <td>{row.source_url ? <a href={row.source_url} target="_blank" rel="noreferrer">{row.source}</a> : row.source}
        {row.prior_url && <> · <a href={row.prior_url} target="_blank" rel="noreferrer">3분기 보고서</a></>}
        {row.indicator_url && row.indicator_url !== row.source_url && <> · <a href={row.indicator_url} target="_blank" rel="noreferrer">{row.indicator_source}</a></>}</td>
    </tr>)}
  </tbody></table></div>;
}

function PeriodHistory({ticker, rows}: {ticker: string; rows: StockStatement[]}) {
  const [selection, select] = useState<StockStatement["type"] | null>(() => {
    try {
      const last = sessionStorage.getItem("statementPeriod");
      return last === "annual" || last === "quarterly" ? last : null;
    } catch { return null; }
  });
  const [year, setYear] = useState("");
  const [prices, setPrices] = useState<StockHistory | null>(null);
  const [failed, setFailed] = useState(false);
  const type = selection ?? (rows.some(r => r.type === "quarterly") ? "quarterly"
    : rows.some(r => r.type === "annual") ? "annual" : rows.length ? "semiannual" : "quarterly");
  useEffect(() => {
    const controller = new AbortController();
    getPublishedStockHistory(ticker, controller.signal).then(setPrices).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [ticker]);
  const history = useMemo(() => periodIndicators(prices?.history ?? [], type), [prices, type]);
  const years = [...new Set([...rows.map(r => r.period_end.slice(0, 4)), ...history.map(r => r.date.slice(0, 4))])].sort().reverse();
  const periods = rows.filter(r => r.type === type);
  const groups = periods.filter(r => r.period_end.startsWith(year));
  const indicators = history.filter(r => r.date.startsWith(year));
  return <>
    <div className="financialControls">
      <div className="semiPeriodTabs" role="group" aria-label="실적 조회 주기">
        {(["quarterly", "annual", "semiannual"] as const).filter(k => k !== "semiannual" || rows.some(r => r.type === k)).map(k =>
          <button key={k} type="button" className={type === k ? "active" : ""} aria-pressed={type === k}
            onClick={() => {
              select(k);
              try { if (k !== "semiannual") sessionStorage.setItem("statementPeriod", k); } catch { /* storage disabled */ }
            }}>{labels[k]}</button>)}
      </div>
      <select aria-label="조회 연도" value={year} onChange={event => setYear(event.target.value)}>
        <option value="">전체 연도</option>{years.map(y => <option key={y} value={y}>{y}년</option>)}
      </select>
      <span role="status">{labels[type]} 실적 {groups.length}건{periods.length > 0 && !year && ` · ${periods[0].period_end} ~ ${periods.at(-1)!.period_end}`}</span>
    </div>
    {groups.length ? <StatementTable key={type + year} rows={groups} />
      : <p className="semiEmpty">{year && year + "년 "}{labels[type]} 실적을 확인하지 못했습니다.
        {(Object.keys(labels) as StockStatement["type"][]).filter(k => k !== type && rows.some(r => r.type === k && r.period_end.startsWith(year)))
          .map(k => <span key={k}> {labels[k]} 자료가 있습니다.</span>)}</p>}
    {groups.some(row => row.total_assets != null || row.total_debt != null || row.operating_cash_flow != null || row.free_cash_flow != null) ? <details><summary>자산 · 부채 · 현금흐름</summary><div className="semiTableWrap"><table className="semiTable"><thead><tr><th>회계기간 종료일</th><th>구분</th><th>통화</th><th className="semiNumber">총자산</th><th className="semiNumber">총차입금</th><th className="semiNumber">영업현금흐름</th><th className="semiNumber">잉여현금흐름</th></tr></thead><tbody>
        {[...groups].reverse().map(row => <tr key={`${row.type}:${row.period_end}:${row.currency}`}><td>{row.period_end}</td><td>{labels[row.type]}</td><td>{row.currency}</td>{["total_assets", "total_debt", "operating_cash_flow", "free_cash_flow"].map(key => <td className="semiNumber" key={key}>{amount(row[key as keyof StockStatement] as number | null | undefined)}</td>)}</tr>)}
      </tbody></table></div></details> : null}
    <p className="semiFootnote">이익률은 매출이 양수인 경우에만 표시합니다. EPS·BPS·PER은 해당 기간 자료가 있는 경우에만 표시합니다. 과거 주당 수치는 공시별 주식 분할 반영 기준이 다를 수 있습니다.</p>
    <h3>{labels[type]}별 주가 지표{prices && ` · ${prices.currency}`}</h3>
    {indicators.length ? <div className="semiTableWrap periodTable" key={"prices" + type + year}>
      <table className="semiTable" aria-label="기간별 주가 지표"><thead><tr><th>기간</th><th>마지막 거래 기록</th>
        {["종가", "전기 대비", "52주 최고 종가", "52주 최저 종가"].map(n => <th className="semiNumber" key={n}>{n}</th>)}</tr></thead>
        <tbody>{indicators.map(p => <tr key={p.date}><th scope="row">{p.label}</th><td>{p.date}</td>
          <td className="semiNumber">{priceText(p.close)}</td><td className="semiNumber">{percent(p.change)}</td>
          <td className="semiNumber">{priceText(p.high)}{p.partial && "*"}</td><td className="semiNumber">{priceText(p.low)}{p.partial && "*"}</td>
        </tr>)}</tbody>
      </table></div> : <p className="semiEmpty">{failed ? "저장된 주가를 불러오지 못했습니다." : prices ? "해당 기간의 주가 기록이 없습니다." : "주가 기록을 확인하고 있습니다."}</p>}
    {prices && <p className="semiFootnote">달력 기준으로 각 기간의 마지막 저장 종가를 사용합니다. 전기 대비는 직전 기간 종가 기준이며, 진행 중인 기간도 포함합니다. *는 52주 미만 기록입니다.</p>}
  </>;
}
export function StockInformationPanel({ticker, exchange, refreshKey}: {ticker: string; exchange?: string; refreshKey?: string}) {
  const load = useCallback((signal: AbortSignal, fromSource = false) => getStockInformation(ticker, exchange, signal, fromSource), [ticker, exchange, refreshKey]);
  const {data, error, loading, refreshing, refresh} = usePollingData(load, 300000);
  return <section className="semiPanel stockInformationPanel">
    <div className="semiPanelHeading semiHeadingSplit"><h2>실적 · 투자 지표</h2><button type="button" className="semiTextButton" disabled={refreshing} onClick={refresh}>{refreshing ? "정보 조회 중…" : "정보 다시 조회"}</button></div>
    {error ? <ErrorNotice message={error} /> : null}{loading ? <p>종목 정보를 확인하고 있습니다.</p> : null}
    {data ? <>
      <p className="semiFootnote">시세·지표 조회 {formatDateTime(data.fetched_at)} · 실적 조회 {formatDateTime(data.financials_fetched_at ?? data.fetched_at)}{data.quote?.provider_time ? ` · 시세 기준 봉 시각 ${formatDateTime(data.quote.provider_time)}` : ""}</p>
      {data.company?.sector || data.company?.industry ? <p>{[data.company.sector, data.company.industry].filter(Boolean).join(" / ")}</p> : null}
      <p className="stockEmployeeCount">임직원 {data.company?.number_of_employees != null ? `${data.company.number_of_employees.toLocaleString("ko-KR")}명` : "미제공"}
        {data.company?.employees_as_of ? ` · ${data.company.employees_as_of} 기준` : ""}
        {data.company?.employees_scope ? ` · ${data.company.employees_scope}` : ""}
        {data.company?.employees_source_url && <>{" · "}<a href={data.company.employees_source_url} target="_blank" rel="noreferrer">{data.company.employees_source ?? "공시 원문"}</a></>}
      </p>
      {data.quote ? <p>최근 제공 가격 {priceText(data.quote.price)} {data.quote.currency} · 시가총액 {formatMarketCap(data.quote)}</p> : null}
      {data.quote?.provider_date ? <p className="semiFootnote">일봉 제공일 {data.quote.provider_date} · 현재 시세가 제공되지 않아 마지막 확인 가격을 표시합니다.</p> : null}
      <h3>현재 투자 지표</h3>
      <div className="semiTableWrap"><table className="semiTable stockMetricTable" aria-label="투자 지표"><thead><tr><th className="semiNumber" scope="col">PER</th><th className="semiNumber" scope="col">PBR</th><th className="semiNumber" scope="col">EPS<small>{data.metrics_currency ?? "통화 미확인"}</small></th><th className="semiNumber" scope="col">배당수익률</th><th className="semiNumber" scope="col">52주 최고<small>{data.quote?.currency ?? "통화 미확인"}</small></th><th className="semiNumber" scope="col">52주 최저<small>{data.quote?.currency ?? "통화 미확인"}</small></th></tr></thead><tbody><tr>
        {["per", "pbr", "eps", "dividend_yield", "high_52_week", "low_52_week"].map(key => <td key={key} className="semiNumber">{metricText(key, data.metrics[key])}</td>)}
      </tr></tbody></table></div>
      <PeriodHistory key={ticker} ticker={ticker} rows={data.financials} />
      <p className="semiFootnote">실적은 각 행에 표시된 통화와 회계기간 기준입니다. 기업 발표와 감사 후 공시 수치는 다를 수 있습니다. 자료가 없는 기간은 추정하지 않습니다.</p>
      {data.warnings.map((warning, index) => <p className="semiFootnote" role="status" key={index}>{warning.startsWith("과거 확정 실적 조회 실패:") ? "일부 과거 확정 실적을 제공처에서 가져오지 못했습니다. 확인된 실적만 표시합니다." : warning}</p>)}
      {data.historical_financials_warning ? <p className="semiFootnote" role="status">일부 과거 실적은 원본에서 확인하지 못했습니다. 확인된 회계기간만 표시합니다.</p> : null}
    </> : null}
  </section>;
}
