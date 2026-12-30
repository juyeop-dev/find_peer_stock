import { MobileCalendar, MobileDetails, useMobile } from "../components/MobileLayout";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ErrorNotice } from "../components/ErrorNotice";
import { LoadingSpinner } from "../components/LoadingSpinner";
import { MoreStocks, useStockList } from "../components/StockListPagination";
import { NewHighCalendar } from "../components/NewHighCalendar";
import { PeriodReturns } from "../components/PeriodReturns";
import { DataRefreshStatus } from "../components/DataRefreshStatus";
import { getNewHighIndex, getNewHighReport, getSiteIndex } from "../dataClient/staticStockDataClient";
import { usePollingData } from "../dataClient/usePollingData";
import { compareMarketCapDesc, formatDateTime, formatMarketCap } from "../dataClient/formatters";
import { getExternalQuoteLink } from "../dataClient/externalLinks";
import { calendarStockLink } from "../dataClient/stockDetailLinks";
import type { HighType, NewHighCounts, NewHighEntry, NewHighIndex, NewHighRefresh } from "../dataClient/newHighTypes";
import { livePriceLabel, sourceMetadata } from "../dataClient/liveStockDataClient";
import { capFor, loadMarketCaps, type CapResult } from "../dataClient/newHighMarketCaps";

function MarketCap({cap}: {cap: CapResult}) {
  const title = cap.fetchedAt ? `시총 조회 ${formatDateTime(cap.fetchedAt)}` : undefined;
  return <small className="newHighMarketCap" title={title}>
    {cap.status === "current" ? `현재 시총 ${formatMarketCap(cap)}`
      : cap.status === "previous" ? `이전 시총 ${formatMarketCap(cap)}`
      : cap.status === "pending" ? "시총 조회 중…"
      : cap.status === "failed" ? "시총 조회 실패" : "시총 미제공"}
  </small>;
}

const EMPTY_COUNTS: NewHighCounts = { total: 0, high_52_week: 0, high_all_time: 0 };
const HIGH_TYPES: { id: HighType; label: string; description: string }[] = [
  { id: "all_time", label: "역대 신고가", description: "상장 이후 최고가를 새로 기록한 종목" },
  { id: "52_week", label: "52주 신고가", description: "최근 52주 최고가를 새로 기록한 종목" }
];
const REFRESH_LABELS: Record<NewHighRefresh["status"], string> = {
  updated: "갱신 완료", pending: "갱신 대기", error: "갱신 지연", closed: "휴장", unsupported: "자동 수집 미지원"
};
const REFRESH_DESCRIPTIONS: Record<NewHighRefresh["status"], string> = {
  updated: "장 마감 후 신고가 기록을 갱신했습니다.",
  pending: "장 마감 후 게시할 기록을 기다리고 있습니다.",
  error: "최신 기록을 가져오지 못했습니다. 자동으로 다시 시도하며, 기존 기록은 계속 확인할 수 있습니다.",
  closed: "해당 날짜는 휴장일입니다. 다음 거래일 장 마감 후 갱신합니다.",
  unsupported: "이 시장은 아직 자동 수집을 지원하지 않습니다. 등록된 기록만 조회할 수 있습니다."
};
const DEFAULT_REASON = "신고가 배경 미확인";
const MARKET_CURRENCIES: Record<string, string> = {
  korea: "KRW", japan: "JPY", taiwan: "TWD", us: "USD", china: "CNY", europe: "EUR"
};
const EXCHANGE_CURRENCIES: Record<string, string> = { LSE: "GBP", SIX: "CHF" };

function detailedIndustry(entry: NewHighEntry): string | null {
  if (!entry.description) return null;
  const separator = entry.description.lastIndexOf(" · ");
  if (separator < 0) return null;
  const detail = entry.description.slice(separator + 3).trim();
  return detail && detail !== entry.category ? detail : null;
}

function standaloneDescription(entry: NewHighEntry): string | null {
  if (!entry.description || entry.description.startsWith(`${entry.name} · `)) return null;
  return entry.description;
}

function isIndustryReason(reason: string): boolean {
  return reason === DEFAULT_REASON || reason.startsWith("업종:");
}

function formatSessionPrice(entry: NewHighEntry, marketId: string): string {
  if (entry.session_close == null) return "종가 미등록";
  const currency = entry.currency ?? EXCHANGE_CURRENCIES[entry.exchange] ?? MARKET_CURRENCIES[marketId] ?? "";
  const maximumFractionDigits = currency === "KRW" || currency === "JPY"
    ? 0 : Math.abs(entry.session_close) < 1 ? 4 : 2;
  const price = new Intl.NumberFormat("ko-KR", { maximumFractionDigits }).format(entry.session_close);
  return `종가 ${price}${currency ? ` ${currency}` : ""}`;
}

function validDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number(value.slice(0, 4)) < 1) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function dateInTimezone(timezone: string): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(new Date());
  return ["year", "month", "day"].map((type) => parts.find((part) => part.type === type)?.value).join("-");
}

function readableDate(value: string): string {
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "UTC", year: "numeric", month: "long", day: "numeric", weekday: "long"
  }).format(new Date(`${value}T00:00:00Z`));
}

function isWeekend(value: string): boolean {
  const weekday = new Date(`${value}T00:00:00Z`).getUTCDay();
  return weekday === 0 || weekday === 6;
}

export function NewHighPage() {
  const small = useMobile();
  const [params, setParams] = useSearchParams();
  const requestedMarket = params.get("market") ?? "korea";
  const loadIndex = useCallback((signal: AbortSignal, fromSource = false, current?: NewHighIndex | null) => getNewHighIndex(signal, fromSource, current, requestedMarket), [requestedMarket]);
  const { data: index, error: indexError, loading: indexLoading,
    refreshing: indexRefreshing, lastCheckedAt, lastSourceAt, refresh: refreshIndex } = usePollingData(loadIndex);
  const { data: peerIndex, refreshing: peersRefreshing, reload: refreshPeers } = usePollingData(getSiteIndex);
  const [month, setMonth] = useState("");
  const [search, setSearch] = useState("");
  const [capSort, setCapSort] = useState<"session" | "current">("session");
  const [highType, setHighType] = useState<HighType | "all">("all");
  const peerTickers = useMemo(() => new Set(peerIndex?.stocks
    .filter((stock) => !stock.exclude_from_peer_comparison).map((stock) => stock.ticker) ?? []), [peerIndex]);

  const market = index?.markets.find((item) => item.id === params.get("market"))
    ?? index?.markets.find((item) => item.id === "korea") ?? index?.markets[0];
  const marketId = market?.id ?? "korea";
  const marketRefresh = index?.refresh?.[marketId];
  const today = dateInTimezone(market?.timezone ?? "Asia/Seoul");
  const marketReports = useMemo(() => (index?.reports ?? [])
    .filter((item) => item.market === marketId)
    .sort((a, b) => b.date.localeCompare(a.date)), [index, marketId]);
  const closedDates = useMemo(() => new Map((index?.closures ?? [])
    .filter((item) => item.market === marketId)
    .map((item) => [item.date, item.reason ?? ""] as const)), [index, marketId]);
  const requestedDate = params.get("date");
  const selectedDate = validDate(requestedDate) ? requestedDate : marketReports[0]?.date ?? today;
  const requestedExchange = params.get("exchange");
  const exchange = requestedExchange === "all" || market?.exchanges.some((item) => item.id === requestedExchange)
    ? requestedExchange! : market?.default_exchange ?? "all";
  const exchangeLabel = exchange === "all" ? "전체 거래소"
    : market?.exchanges.find((item) => item.id === exchange)?.label ?? exchange;
  const indexedReport = marketReports.find((item) => item.date === selectedDate);
  const hasReport = Boolean(indexedReport);
  const isClosedDate = !hasReport && (isWeekend(selectedDate) || closedDates.has(selectedDate));
  const closureReason = closedDates.get(selectedDate);
  const loadReport = useCallback(async (signal: AbortSignal, fromSource = false) => {
    const payload = await getNewHighReport(marketId, selectedDate, signal, fromSource);
    if (payload.date !== selectedDate || payload.market !== marketId) {
      throw new Error("선택한 날짜와 기록이 일치하지 않습니다. 새로고침해 주세요.");
    }
    return payload;
  }, [marketId, selectedDate]);
  const { data: reportData, error: reportError, loading: reportLoading,
    refreshing: reportRefreshing, lastSourceAt: reportSourceAt, refresh: refreshReport } = usePollingData(hasReport ? loadReport : null);
  const report = hasReport && reportData?.date === selectedDate && reportData.market === marketId ? reportData : null;

  // Keep historical prices visible while the current valuations load.
  const [valuations, setValuations] = useState<{scope: string; results: Map<string, CapResult>}>();
  const scope = marketId + ":" + selectedDate;
  useEffect(() => {
    if (!report?.entries.length) return;
    const controller = new AbortController();
    loadMarketCaps(report.entries, controller.signal, Boolean(sourceMetadata(report).source_fetched_at))
      .then(results => { if (!controller.signal.aborted) setValuations({scope, results}); });
    return () => controller.abort();
  }, [report, scope]);
  const caps = valuations?.scope === scope ? valuations.results : undefined;

  useEffect(() => { setMonth(selectedDate.slice(0, 7)); }, [selectedDate, marketId]);

  async function refresh() {
    await refreshIndex();
    await refreshReport();
    await refreshPeers();
  }

  const days = useMemo(() => Object.fromEntries(marketReports.map((item) => [
    item.date, exchange === "all" ? item.counts : item.exchanges[exchange] ?? EMPTY_COUNTS
  ])), [marketReports, exchange]);
  const entries = useMemo(() => (report?.entries ?? [])
    .filter((entry) => exchange === "all" || entry.exchange === exchange)
    .map(entry => ({...entry, cap: capFor(entry, caps)})), [report, exchange, caps]);
  const counts = report ? {
    total: entries.length,
    high_52_week: entries.filter((entry) => entry.high_type === "52_week").length,
    high_all_time: entries.filter((entry) => entry.high_type === "all_time").length
  } : undefined;
  const query = search.trim().toLocaleLowerCase();
  const sessionUnits = new Set(entries.flatMap(row => row.session_cap?.date === selectedDate
    ? [row.session_cap.market_cap_currency] : []));
  const bySession = capSort === "session" && sessionUnits.size === 1;
  const filteredEntries = entries.filter((entry) => (highType === "all" || entry.high_type === highType)
    && [entry.name, entry.ticker, entry.category, entry.reason, entry.description,
      report?.category_reasons?.[entry.category]].filter(Boolean).join(" ").toLocaleLowerCase().includes(query))
    .sort((left, right) => (bySession
      ? (right.session_cap?.market_cap ?? 0) - (left.session_cap?.market_cap ?? 0)
      : compareMarketCapDesc(left.cap, right.cap)) || left.ticker.localeCompare(right.ticker));
  const stockList = useStockList(filteredEntries, JSON.stringify([marketId, selectedDate, exchange, highType, query, bySession]));
  const shownEntries = new Set(stockList.visible);

  function selectDate(date: string) {
    setParams({ market: marketId, exchange, date });
    setMonth(date.slice(0, 7));
  }

  function selectMarket(id: string) {
    const nextMarket = index?.markets.find((item) => item.id === id);
    if (!nextMarket) return;
    setParams({ market: id, exchange: nextMarket.default_exchange });
    setSearch("");
    setHighType("all");
  }

  function selectExchange(id: string) {
    setParams({ market: marketId, exchange: id,
      ...(validDate(requestedDate) ? { date: requestedDate } : {}) });
  }

  return (
    <main className="pageShell newHighPage">
      <header className="newHighHeader">
        <div>
          <p className="eyebrow">DAILY MARKET ARCHIVE</p>
          <h1>신고가 캘린더</h1>
          <p className="newHighLead">새로운 고점을 만든 종목의 업종과 당시 종가를 날짜별로 살펴보세요.</p>
        </div>
        <Link className="newHighButton" to={`/calendar-history?kind=new-highs&market=${marketId}`}>{small ? "누적 기록 →" : "월별·연도별 누적 기록 →"}</Link>
      </header>

      <DataRefreshStatus refreshing={indexRefreshing || reportRefreshing || peersRefreshing}
        cadence="daily" lastCheckedAt={lastCheckedAt} lastSourceAt={reportSourceAt ?? lastSourceAt} generatedAt={peerIndex?.generated_at} onRefresh={refresh} />

      {indexError ? <ErrorNotice message={indexError} /> : null}
      {!index && indexLoading ? <LoadingSpinner /> : null}
      {index && market ? <>
        {!small && <div className="newHighMarkets" role="group" aria-label="국가별 시장">
          {index.markets.map((item) => {
            const recorded = index.recordedMarkets?.includes(item.id) || index.reports.some((record) => record.market === item.id);
            const refreshStatus = index.refresh?.[item.id]?.status;
            return <button key={item.id} aria-pressed={marketId === item.id}
              onClick={() => selectMarket(item.id)}>
              {item.label}<span>{refreshStatus ? REFRESH_LABELS[refreshStatus] : recorded ? "기록 있음" : "기록 대기"}</span>
            </button>;
          })}
        </div>}

        <MobileDetails label={`${market.label} 자동 갱신 · ${marketRefresh ? REFRESH_LABELS[marketRefresh.status] : "갱신 정보 대기"}`}>
        <div className={`newHighRefreshNotice ${marketRefresh?.status ?? "pending"}`} role="status">
          <strong>{market.label} 자동 갱신 · {marketRefresh ? REFRESH_LABELS[marketRefresh.status] : "갱신 정보 대기"}</strong>
          {marketRefresh ? <p>{REFRESH_DESCRIPTIONS[marketRefresh.status]}</p> : null}
          <div className="newHighRefreshDates">
            <span>최근 게시 거래일 · {marketReports[0]?.date ?? "아직 없음"}</span>
            {marketRefresh?.target_date ? <span>갱신 대상 거래일 · {marketRefresh.target_date}</span> : null}
            {marketRefresh?.last_success_date ? <span>최근 갱신 성공 거래일 · {marketRefresh.last_success_date}</span> : null}
            {marketRefresh?.last_success_at ? <span>최근 갱신 완료 · {formatDateTime(marketRefresh.last_success_at)}</span> : null}
            {marketRefresh?.status === "error" && marketRefresh.next_retry_at
              ? <span>다음 재시도 · {formatDateTime(marketRefresh.next_retry_at)}</span> : null}
          </div>
          {market.refresh_after && marketRefresh?.status !== "unsupported"
            ? <p>갱신 시작 · 현지 거래일 {market.refresh_after} 이후 ({market.timezone})</p> : null}
        </div>

        </MobileDetails>
        <div className="newHighLayout">
          <MobileCalendar date={selectedDate} records={marketReports} onSelect={selectDate}
            onLatest={() => setParams({ market: marketId, exchange })} markets={index.markets} market={marketId} onMarket={selectMarket}>
          {(select, latest) =>
          <aside className="newHighSidebar" aria-label="신고가 날짜 선택">
            <div className="newHighScope">
              <span className="eyebrow">조회 시장</span>
              <strong>{market.label}</strong>
              <div className="newHighExchanges" role="group" aria-label="거래소 선택">
                {[{ id: "all", label: "전체" }, ...market.exchanges].map((item) => (
                  <button key={item.id} aria-pressed={exchange === item.id}
                    onClick={() => selectExchange(item.id)}>
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <NewHighCalendar month={month || selectedDate.slice(0, 7)} selectedDate={selectedDate}
              today={today} days={days} closedDates={closedDates}
              onMonthChange={setMonth} onSelectDate={select} />
            <div className="newHighArchiveMeta">
              <label>월 바로 이동
                <input type="month" aria-label="조회할 달" value={month || selectedDate.slice(0, 7)}
                  min="0001-01" max="9999-12"
                  onChange={(event) => {
                    if (validDate(`${event.target.value}-01`)) setMonth(event.target.value);
                  }} />
              </label>
              <p><strong>{marketReports.length}일</strong>의 기록이 쌓였어요.</p>
              {marketReports[0] ? <button className="newHighTextButton"
                onClick={latest}>최신 기록 자동 보기 · {marketReports[0].date} →</button>
                : <p>첫 기록이 등록되면 달력에 표시됩니다.</p>}
              <p>{validDate(requestedDate)
                ? "선택한 날짜를 보고 있습니다. 최신 기록 자동 보기로 돌아갈 수 있습니다."
                : "새 거래일 기록이 등록되면 자동으로 이동합니다."}</p>
              <p className="newHighTimezone">날짜는 각 시장의 현지 거래일 기준입니다.</p>
            </div>
          </aside>}
          </MobileCalendar>

          <section className="newHighReport" aria-label="선택한 날짜의 신고가" aria-busy={reportLoading}>
            <div className="newHighReportHeading">
              <div>
                {small ? <select aria-label="거래소 선택" value={exchange} onChange={event => selectExchange(event.target.value)}>
                  <option value="all">전체 거래소</option>
                  {market.exchanges.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select> : <p className="eyebrow">{market.label} · {exchangeLabel}</p>}
                <h2>{readableDate(selectedDate)}</h2>
              </div>
              <span className={`newHighRecordStatus${hasReport ? " isRecorded" : isClosedDate ? " isClosed" : ""}`}>
                {hasReport ? "기록 등록됨" : isClosedDate ? "휴장" : "미등록"}
              </span>
            </div>

            <div className="newHighStats">
              <div><span>전체 신고가</span><strong>{counts?.total ?? "—"}<small>종목</small></strong></div>
              <div className="allTimeStat"><span><i />역대 신고가</span><strong>{counts?.high_all_time ?? "—"}<small>종목</small></strong></div>
              <div className="weekStat"><span><i />52주 신고가</span><strong>{counts?.high_52_week ?? "—"}<small>종목</small></strong></div>
            </div>
            <MobileDetails label={report?.summary ? "집계 기준 · 시장 메모" : "신고가 집계 기준"}><p className="newHighCountNote">장중 신고가 기준이며 음봉과 전일 대비 하락 마감은 제외합니다. 역대 신고가는 52주 신고가에 중복 집계하지 않습니다.</p>
              {small && report?.summary && <div className="newHighDailyNote"><span>오늘의 시장 메모</span><p>{report.summary}</p></div>}
            </MobileDetails>

            {reportLoading ? <LoadingSpinner /> : null}
            {reportError ? <ErrorNotice message={reportError} /> : null}
            {!hasReport ? <div className="newHighEmpty" role="status">
              <span className="newHighEmptyIcon" aria-hidden="true">▦</span>
              <h3>{isClosedDate ? `${market.label} 시장 휴장일입니다`
                : marketRefresh?.status === "unsupported" && marketReports.length === 0
                ? "이 시장은 아직 자동 수집을 지원하지 않습니다"
                : marketReports.length === 0 ? "아직 등록된 신고가 기록이 없습니다" : "이 날짜의 기록이 아직 없습니다"}</h3>
              <p>{isClosedDate ? `${closureReason ? `${closureReason}로 ` : ""}거래가 열리지 않아 신고가 기록이 생성되지 않습니다.`
                : marketRefresh?.status === "unsupported" && marketReports.length === 0
                ? "기록이 등록되면 해당 거래일의 신고가 종목과 업종을 확인할 수 있습니다."
                : marketReports.length === 0
                ? `${market.label} 시장의 첫 기록을 기다리고 있어요. 매일의 기록이 등록되면 이곳에 종목과 업종이 쌓입니다.`
                : "달력에 표시된 날짜를 선택하면 해당 거래일의 신고가 종목과 업종을 확인할 수 있습니다."}</p>
              <span>{isClosedDate ? "평일 휴장은 다음 정상 거래일의 직전 거래일을 대조해 확인합니다."
                : "미등록 날짜는 신고가 0종목을 뜻하지 않습니다."}</span>
            </div> : null}

            {report ? <>
              {!small && report.summary ? <div className="newHighDailyNote"><span>오늘의 시장 메모</span><p>{report.summary}</p></div> : null}
              <div className="newHighFilters">
                <div className="newHighTypeFilters" role="group" aria-label="신고가 유형">
                  <button aria-pressed={highType === "all"} onClick={() => setHighType("all")}>전체</button>
                  {HIGH_TYPES.map((type) => <button key={type.id} aria-pressed={highType === type.id}
                    onClick={() => setHighType(type.id)}>{type.label}</button>)}
                </div>
                <input type="search" value={search} placeholder="종목명, 티커, 업종 검색"
                  aria-label="종목명, 티커, 업종 검색" onChange={(event) => setSearch(event.target.value)} />
              </div>
              {entries.length > 0 && <div className="newHighCapControls">
                <span>{sessionUnits.size === 0 ? "이 날짜의 시총 기록이 없습니다."
                  : sessionUnits.size > 1 ? "당시 시총의 통화가 달라 현재 시총순으로 표시합니다."
                  : "당시 시총은 선택한 거래일 기준입니다."}</span>
                <select aria-label="시가총액 정렬" value={bySession ? "session" : "current"}
                  disabled={sessionUnits.size !== 1}
                  onChange={event => setCapSort(event.target.value === "session" ? "session" : "current")}>
                  <option value="session">당시 시총순</option>
                  <option value="current">현재 시총순</option>
                </select>
              </div>}

              {entries.length === 0 ? <div className="newHighEmpty" role="status">
                <h3>등록된 기록에 {exchangeLabel} 신고가 종목이 없습니다</h3>
                <p>이 날짜의 기록은 등록되어 있으며, 선택한 거래소에 해당하는 종목은 0개입니다.</p>
              </div> : filteredEntries.length === 0 ? <div className="newHighEmpty" role="status">
                <h3>조건에 맞는 종목이 없습니다</h3><p>검색어나 신고가 유형을 바꿔보세요.</p>
                <button className="newHighTextButton" onClick={() => { setSearch(""); setHighType("all"); }}>필터 초기화</button>
              </div> : <div className="newHighResults" aria-live="polite">
                {HIGH_TYPES.filter((type) => highType === "all" || type.id === highType).map((type) => {
                  const typedEntries = filteredEntries.filter((entry) => entry.high_type === type.id);
                  if (!typedEntries.some(entry => shownEntries.has(entry))) return null;
                  const groups = new Map<string, typeof typedEntries>();
                  typedEntries.forEach((entry) => groups.set(entry.category, [...(groups.get(entry.category) ?? []), entry]));
                  return <section className={`newHighTypeSection ${type.id}`} key={type.id}>
                    <header><div><h3><i />{type.label}<span>{typedEntries.length}</span></h3><p>{type.description}</p></div></header>
                    {[...groups].filter(([, stocks]) => stocks.some(entry => shownEntries.has(entry))).map(([category, stocks]) => <article className="newHighTheme" key={category}>
                      <header><h4>{category}<span>{stocks.length}종목</span></h4>
                        {report.category_reasons?.[category] ? <p>{report.category_reasons[category]}</p> : null}</header>
                      <ul>{stocks.filter(entry => shownEntries.has(entry)).map((entry) => {
                        const externalQuoteLink = getExternalQuoteLink(entry.ticker);
                        return <li key={entry.ticker}>
                        <div className="newHighStockTop"><div className="newHighStockIdentity"><Link className="newHighStockDetailLink"
                          to={calendarStockLink(entry.ticker, "new-highs", marketId, selectedDate, `/new-highs?${new URLSearchParams({ market: marketId, date: selectedDate, exchange })}`)}
                          title={`${entry.name} 종목 상세 보기`}><strong>{entry.name}</strong><span aria-hidden="true"> ↗</span></Link>
                          <a className="newHighTicker newHighTickerLink" href={externalQuoteLink.href}
                            target="_blank" rel="noreferrer"
                            title={`${entry.ticker} 외부 시세 (${externalQuoteLink.label})`}
                            aria-label={`${entry.ticker} 외부 시세 (${externalQuoteLink.label})`}>
                            {entry.ticker}
                          </a><span className="newHighExchange">{entry.exchange}</span></div>
                          <div className="newHighMarketData">
                            <div className="newHighPriceBlock">
                              <span className="newHighSessionPrice">{formatSessionPrice(entry, marketId)}</span>
                              <small className="newHighSessionCap"
                                title={entry.session_cap ? `${selectedDate} · ${entry.session_cap.source}` : undefined}>
                                {entry.session_cap?.date === selectedDate ? `당시 시총 ${formatMarketCap(entry.session_cap)}` : "당시 시총 미기록"}
                              </small>
                              {livePriceLabel(entry.ticker) ? <small className="sourceQuote">현재 {livePriceLabel(entry.ticker)} · 직접 조회</small> : null}
                              <MarketCap cap={entry.cap} />
                            </div>
                            <span className={`newHighChange ${entry.change_pct == null || entry.change_pct === 0 ? "flat" : entry.change_pct > 0 ? "up" : "down"}`}
                              aria-label={entry.change_pct == null ? "등락률 미등록" : `당일 등락률 ${entry.change_pct}%`}>
                              {entry.change_pct == null ? "등락률 미등록" : `${entry.change_pct > 0 ? "+" : ""}${entry.change_pct.toFixed(2)}%`}
                            </span>
                          </div>
                        </div>
                        <p className="newHighIndustry"><span>업종</span><strong>{entry.category}</strong>
                          {detailedIndustry(entry) ? <em>{detailedIndustry(entry)}</em> : null}</p>
                        {standaloneDescription(entry) ? <p className="newHighDescription">{standaloneDescription(entry)}</p> : null}
                        <PeriodReturns values={entry.period_returns} />
                        {entry.peers?.length ? <p className="newHighPeers"><span aria-label="비교 기업">👀</span>{entry.peers.map((peer, index) => <span key={peer.ticker}>{index > 0 ? ", " : " "}{peer.name}</span>)}</p> : null}
                        {!isIndustryReason(entry.reason) && entry.reason !== report.category_reasons?.[category]
                          ? <p className="newHighReason"><span>확인된 배경</span>{entry.reason}</p> : null}
                        {peerTickers.has(entry.ticker) ? <Link className="newHighPeerLink" to={`/stocks/${encodeURIComponent(entry.ticker)}`}>Peer 비교 보기 →</Link> : null}
                      </li>})}</ul>
                    </article>)}
                  </section>;
                })}
              </div>}
              <MoreStocks {...stockList.more} />
              {report.sources?.length ? <footer className="newHighSources"><strong>자료 출처</strong>
                {report.sources.map((source, i) => source.url && /^https?:\/\//i.test(source.url)
                  ? <a key={i} href={source.url} target="_blank" rel="noopener noreferrer">{source.label} ↗</a>
                  : <span key={i}>{source.label}</span>)}
              </footer> : null}
            </> : null}
          </section>
        </div>
      </> : null}
    </main>
  );
}
