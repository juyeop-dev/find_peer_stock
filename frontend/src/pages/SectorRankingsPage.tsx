import { MobileTable } from "../components/MobileLayout";
import { Fragment, useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { DataRefreshStatus } from "../components/DataRefreshStatus";
import { ErrorNotice } from "../components/ErrorNotice";
import { LoadingSpinner } from "../components/LoadingSpinner";
import { MoreStocks, useStockList } from "../components/StockListPagination";
import { PriceWithChange } from "../components/PriceWithChange";
import { ImeSearchInput } from "../components/ImeSearchInput";
import { getSectorCalendar, getSectorSnapshot, validSectorDate } from "../dataClient/sectorDataClient";
import { loadSectorReturns } from "../dataClient/sectorPriceReturns";
import { SectorCalendar } from "../components/SectorCalendar";
import { usePollingData } from "../dataClient/usePollingData";
import { formatDateTime } from "../dataClient/formatters";
import { formatPercent } from "../dataClient/semiconductorMath";
import { SECTOR_PERIODS, sectorIcon, sectorLabel, sectorMoney, sectorRankings, sortSectors, sortSectorMembers } from "../dataClient/sectorRankings";
import type { SectorLevel, SectorPeriod, SectorSort, SectorStock, SectorWeighting, SectorMemberSort } from "../dataClient/sectorRankings";
import "../styles/sectorRankings.css";

const tone = (value: number | null) => value === null || value === 0 ? "" : value > 0 ? "semiUp" : "semiDown";
export function SectorRankingsPage() {
  const [params, setParams] = useSearchParams();
  const requestedDate = params.get("date") ?? "";
  const load = useCallback((signal: AbortSignal, fromSource = false) => getSectorSnapshot(requestedDate, signal, fromSource), [requestedDate]);
  const { data, loading, error, refreshing, lastCheckedAt, lastSourceAt, refresh } = usePollingData(load, 300_000);
  const { data: calendar, error: calendarError } = usePollingData(getSectorCalendar, 300_000);
  const [month, setMonth] = useState("");
  const level: SectorLevel = params.get("level") === "sector" ? "sector" : "industry";
  const period: SectorPeriod = SECTOR_PERIODS.some(item => item.key === params.get("period")) ? params.get("period") as SectorPeriod : "day";
  const board = ["KOSPI", "KOSDAQ"].includes(params.get("board") ?? "") ? params.get("board")! : "";
  const weighting: SectorWeighting = params.get("weight") === "equal" ? "equal" : "cap";
  const weightingLabel = weighting === "cap" ? "시가총액 가중 (기초 시총 추정)" : "동일 비중 평균";
  const selected = params.get("selected") ?? "";
  const search = params.get("q") ?? "";
  const [sort, setSort] = useState<{ key: SectorSort; direction: "asc" | "desc" }>({ key: "turnover", direction: "desc" });
  const [memberSort, setMemberSort] = useState<{key: SectorMemberSort; direction: "asc" | "desc"}>({key: "return", direction: "desc"});
  function change(key: string, value: string) {
    const next = new URLSearchParams(params);
    value ? next.set(key, value) : next.delete(key);
    if (key === "level" || key === "date") next.delete("selected");
    setParams(next, { replace: true });
  }
  const groups = useMemo(() => data ? sectorRankings(data, level, period, board, weighting) : [], [data, level, period, board, weighting]);
  const visible = useMemo(() => groups.filter(group => !search.trim() || `${group.name} ${group.key} ${group.members.map(stock => `${stock.name} ${stock.code}`).join(" ")}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())), [groups, search]);
  const selection = visible.find(group => group.key === selected);
  const scope = useMemo(() => data && selection && (!requestedDate || data.date === requestedDate) ? {data, selection} : null, [data, selection, requestedDate]);
  const loadSelection = useMemo(() => scope && (async (signal: AbortSignal) => ({ ...await loadSectorReturns(scope.data, scope.selection.members, signal), scope })), [scope]);
  const pricing = usePollingData(loadSelection, 300_000);
  const priced = pricing.data && pricing.data.scope === scope ? pricing.data : null;
  const active = useMemo(() => priced && scope ? sectorRankings({...scope.data, stocks: priced.stocks}, level, period, board, weighting)[0] : selection,
    [priced, scope, selection, level, period, board, weighting]);
  const ranked = useMemo(() => sortSectors(visible.map(group => group.key === active?.key ? active : group), sort.key, sort.direction), [visible, active, sort]);
  const members = useMemo(() => sortSectorMembers(active?.members ?? [], memberSort.key, memberSort.direction, period), [active, period, memberSort]);
  const stockList = useStockList(members, JSON.stringify([data?.date, level, board, active?.key, period, memberSort.key, memberSort.direction]));
  const periodLabel = SECTOR_PERIODS.find(item => item.key === period)!.label;
  const latestStocks = data?.stocks.filter(stock => stock.date === data.date && (!board || stock.exchange === board)) ?? [];
  const returnTo = `/sectors${params.size ? `?${params}` : ""}`;
  const stockLink = (stock: SectorStock) => `/market-stocks/${encodeURIComponent(stock.ticker)}?${new URLSearchParams({ source: "sectors", market: "korea", date: stock.date, returnTo })}`;
  const selectedDate = data?.date ?? ((validSectorDate(requestedDate) ? requestedDate : "") || calendar?.latest_date || "");
  const records = [...(calendar?.records ?? []).filter(record => record.date !== data?.date), ...(data ? [{ date: data.date, fetched_at: data.fetched_at, count: data.stocks.filter(stock => stock.date === data.date).length, industries: sectorRankings(data, "industry", "day").length }] : [])].sort((a, b) => a.date.localeCompare(b.date));
  const latestDate = calendar?.latest_date && calendar.latest_date > (data?.date ?? "") ? calendar.latest_date : data?.date ?? calendar?.latest_date ?? "";
  function selectSector(key: string) { change("selected", selected === key ? "" : key); }
  function heading(key: SectorSort, label: string) {
    const active = sort.key === key;
    return <th scope="col" className="semiNumber" aria-sort={active ? sort.direction === "desc" ? "descending" : "ascending" : "none"}>
      <button className={`semiSortButton ${active ? "active" : ""}`} onClick={() => setSort({ key, direction: active && sort.direction === "desc" ? "asc" : "desc" })}>
        {label}<span aria-hidden="true">{active ? sort.direction === "desc" ? "↓" : "↑" : "↕"}</span>
      </button></th>;
  }
  function memberHeading(key: SectorMemberSort, label: string) {
    const active = memberSort.key === key;
    return <th scope="col" className={["name", "exchange", "basis"].includes(key) ? "" : "semiNumber"} aria-sort={active ? memberSort.direction === "asc" ? "ascending" : "descending" : "none"}><button className={`semiSortButton ${active ? "active" : ""}`} onClick={() => setMemberSort({key, direction: active && memberSort.direction === "desc" ? "asc" : "desc"})}>{label}<span aria-hidden="true">{active ? memberSort.direction === "asc" ? "↑" : "↓" : "↕"}</span></button></th>;
  }
  const memberSection = active ? <section id="sector-constituents" className="sectorConstituents" aria-label={`${active.name} 구성 종목`}><div className="semiPanelHeading semiHeadingSplit"><div><p className="eyebrow">{sectorLabel(active.sector)}</p><h2>{active.name} 구성 종목</h2><p>전체 {members.length}개 · 열 제목을 클릭하면 오름차순·내림차순으로 정렬합니다. 종목을 선택하면 주가·실적 상세 화면으로 이동합니다.</p></div><div className="sectorMemberActions"><strong className={`sectorSelectedReturn ${tone(active.value)}`}>{formatPercent(active.value)}</strong><button type="button" className="semiTextButton" onClick={() => change("selected", "")}>종목 목록 접기</button></div></div>
        {scope && !priced && !pricing.error && <p role="status">선택한 종목의 일봉을 불러오는 중…</p>}
        {pricing.error && <ErrorNotice message={pricing.error} />}
        {priced && priced.errors > 0 && <p className="semiFootnote" role="status">{priced.errors}개 종목의 일봉을 불러오지 못했습니다.</p>}
        <p className="semiFootnote">{weightingLabel} · 단순 평균 {formatPercent(active.equalValue)}.{active.members.some(stock => stock.industry === "Refining & Holdings") ? " 정유 지주는 회사 전체 시가총액을 반영하며 정유 사업만의 가치가 아닙니다." : ""}</p>
        <MobileTable>
        <div className="semiTableWrap"><table className="semiTable sectorMemberTable"><thead><tr>{memberHeading("name", "종목")}{memberHeading("exchange", "시장")}{memberHeading("price", "최근 가격")}{memberHeading("return", `${periodLabel} 등락률`)}{memberHeading("turnover", "거래대금")}{memberHeading("marketCap", "시가총액")}{memberHeading("basis", "분류 근거")}</tr></thead><tbody>{stockList.visible.map(stock => <tr key={stock.ticker}><th scope="row"><Link className="semiStockLink" to={stockLink(stock)}><strong>{stock.name}</strong><span>{stock.code}</span></Link></th><td>{stock.exchange}</td><td className="semiNumber"><PriceWithChange price={stock.price} change={stock.change_pct} /></td><td className={`semiNumber ${tone(stock.returns[period])}`}>{formatPercent(stock.returns[period])}</td><td className="semiNumber">{sectorMoney(stock.turnover)}</td><td className="semiNumber">{sectorMoney(stock.market_cap)}</td><td>{stock.classificationUrl ? <a href={stock.classificationUrl} target="_blank" rel="noreferrer">{stock.classificationNote} ↗</a> : "TradingView"}</td></tr>)}</tbody></table></div>
        </MobileTable>
        <MoreStocks {...stockList.more} />
      </section> : null;
  return <main className="pageShell semiPage sectorRankingsPage">
    <header className="sectorHero"><div><p className="eyebrow">SECTOR RANKING</p><h1>국내 섹터 상승률</h1><p>어느 업종이 오르고, 어디에 거래가 모이는지 한눈에 비교하세요.</p></div><Link className="semiTextButton" to="/semiconductors/trends">반도체 세부 섹터 추이 ↗</Link></header>
    <DataRefreshStatus cadence={data?.archived ? "sector-history" : "sectors"} generatedAt={data?.fetched_at} lastCheckedAt={lastCheckedAt} lastSourceAt={lastSourceAt} refreshing={refreshing} onRefresh={refresh} />
    {calendarError && <ErrorNotice message={calendarError} />}
    {selectedDate && <SectorCalendar month={month || selectedDate.slice(0, 7)} selectedDate={selectedDate} latestDate={latestDate} records={records} onMonthChange={setMonth} onSelectDate={date => { setMonth(date.slice(0, 7)); change("date", date); }} onLatest={() => { setMonth(latestDate.slice(0, 7)); change("date", ""); }} />}
    {loading && <LoadingSpinner />}{error && <ErrorNotice message={error} />}
    {data && <>
      {data.reconstruction && <p className="semiFootnote" role="status"><strong>과거 주가 재구성 · {data.reconstruction.classification_date} 업종 분류 기준</strong> · {data.reconstruction.note}</p>}
      {data.reconstruction && !data.reconstruction.market_cap_restored && weighting === "cap" && <p className="semiFootnote" role="status">당시 시가총액이 없어 가중 등락률을 계산할 수 없습니다. 계산 방식에서 ‘동일 비중 평균’을 선택하면 당시 수익률의 단순 평균을 볼 수 있습니다.</p>}
      {data.historical_metrics && <p className="semiFootnote" role="status"><a href={data.historical_metrics.source_url} target="_blank" rel="noreferrer">KRX 일별 확정 시가총액·거래대금 복원</a> · {data.historical_metrics.date} 기준 {data.historical_metrics.matched.toLocaleString("ko-KR")}종목{data.historical_metrics.unmatched ? ` · 원본 미확인 ${data.historical_metrics.unmatched}종목` : ""}. 거래대금은 시간외가 포함될 수 있어 15:30 시점 값과 구분합니다.</p>}
      <div className="sectorSummary" aria-label="집계 요약"><div><span>거래일</span><strong>{data.date}</strong></div><div><span>집계 종목</span><strong>{latestStocks.length.toLocaleString("ko-KR")}개</strong></div><div><span>섹터</span><strong>{groups.length.toLocaleString("ko-KR")}개</strong></div><div><span>전체 거래대금</span><strong>{sectorMoney(groups.some(group => group.turnover !== null) ? groups.reduce((sum, group) => sum + (group.turnover ?? 0), 0) : null)}</strong></div></div>
      <section className="semiPanel sectorRankingPanel" aria-label="섹터별 순위">
        <div className="sectorControls"><div className="semiPeriodTabs" aria-label="수익률 기간">{SECTOR_PERIODS.map(item => <button key={item.key} className={period === item.key ? "active" : ""} aria-pressed={period === item.key} onClick={() => change("period", item.key)}>{item.label}</button>)}</div>
          <div className="sectorFilters"><label>분류<select value={level} onChange={event => change("level", event.target.value)}><option value="industry">세부 업종</option><option value="sector">대분류</option></select></label><label>시장<select value={board} onChange={event => change("board", event.target.value)}><option value="">KOSPI + KOSDAQ</option><option>KOSPI</option><option>KOSDAQ</option></select></label><label>계산 방식<select aria-label="등락률 계산 방식" value={weighting} onChange={event => change("weight", event.target.value)}><option value="cap">시가총액 가중</option><option value="equal">동일 비중 평균</option></select></label><label className="sectorSearch"><span className="sectorSrOnly">섹터·종목 검색</span><ImeSearchInput type="search" placeholder="섹터·종목 검색" value={search} onValueChange={value => change("q", value)} /></label></div></div>
        <div className="sectorTableCaption"><p><strong>{ranked.length}개 섹터</strong> · {periodLabel} 등락률{data.archived ? " · 과거 기록은 섹터를 선택하면 계산합니다." : ""}</p><span>조회 {formatDateTime(data.fetched_at)}</span></div>
        <div className="semiTableWrap"><table className="semiTable sectorRankingTable"><caption className="sectorSrOnly">국내 섹터 목록. 섹터 이름을 선택하면 구성 종목과 {periodLabel} 등락률을 볼 수 있습니다.</caption><thead><tr><th scope="col">순위</th><th scope="col">섹터</th>{heading("return", "등락률")}{heading("turnover", "거래대금")}{heading("marketCap", "시가총액")}<th scope="col">대표 종목</th>{heading("count", "종목 수")}</tr></thead><tbody>
          {ranked.map((group, index) => <Fragment key={group.key}><tr data-sector={group.key} className={active?.key === group.key ? "selected" : ""}><td className="sectorRank">{index + 1}</td><th scope="row"><button className="sectorNameButton" aria-pressed={active?.key === group.key} aria-expanded={active?.key === group.key} aria-controls="sector-constituents" onClick={() => selectSector(group.key)}><span className="sectorIcon" aria-hidden="true">{sectorIcon(group.sector)}</span><span>{group.name}</span><span className="sectorExpandIcon" aria-hidden="true">{active?.key === group.key ? "▴" : "▾"}</span></button></th>
            <td className={`semiNumber sectorReturn ${tone(group.value)}`}>{formatPercent(group.value)}{group.returnCount < group.members.length && (group.value !== null || group.key === active?.key && priced) && <small>{group.returnCount}/{group.members.length}개</small>}</td>
            <td className="semiNumber">{sectorMoney(group.turnover)}{group.turnoverCount !== group.members.length && <small>{group.turnoverCount}/{group.members.length}개 제공</small>}</td><td className="semiNumber">{sectorMoney(group.marketCap)}{group.capCount !== group.members.length && <small>{group.capCount}/{group.members.length}개 제공</small>}</td>
            <td><Link className="sectorRepresentative" to={stockLink(group.representative)}><span className="sectorCompanyBadge" aria-hidden="true">{group.representative.name.slice(0, 2)}</span><span>{group.representative.name}{group.members.length > 1 ? <small>외 {group.members.length - 1}개</small> : null}</span></Link></td><td className="semiNumber"><button className="semiTextButton" onClick={() => selectSector(group.key)} aria-expanded={active?.key === group.key} aria-controls="sector-constituents" aria-label={`${group.name} ${group.members.length}개 구성 종목 보기`}>{group.members.length}개</button></td></tr>{active?.key === group.key && <tr className="sectorExpansionRow"><td colSpan={7}>{memberSection}</td></tr>}</Fragment>)}
        </tbody></table></div>
        {!ranked.length && <p className="semiEmpty" role="status">검색 조건에 맞는 섹터가 없습니다.</p>}
        <p className="semiFootnote">{data.universe}. {data.stale_count ? `최신 거래일 자료가 없는 ${data.stale_count}종목은 순위에서 제외했습니다. ` : ""}{weighting === "cap" ? "수익률 또는 양수 시가총액이 없거나 수익률이 -100% 이하인 종목은 가중 계산에서 제외합니다." : "등락률이 없는 종목은 평균에서 제외합니다."} 일부 종목만 계산 가능하면 계산 종목 수를 표시합니다.</p>
      </section>

      <p className="semiFootnote sectorMethodology">종목별 등락률은 저장된 조정 종가와 비교 기준일 이전의 마지막 종가로 계산합니다. 최근 시세는 종목별 관측 가격을 사용합니다. 가격 기준이 확인되는 경우 저장 일봉과 연결합니다. 시가총액 가중은 제공 시가총액 ÷ (1 + 기간 수익률)로 기초 시가총액을 추정해 구성 종목 수익률을 가중 평균합니다. 동일 비중은 종목별 수익률의 단순 평균입니다. {data.historical_metrics ? "시가총액과 거래대금은 해당 날짜의 KRX 일별 확정 자료입니다. 대표 종목은 당시 시가총액이 가장 큰 종목입니다." : data.reconstruction ? "거래대금은 당시 종가×거래량 추정치이며 시가총액은 미제공입니다. 대표 종목은 추정 거래대금이 가장 큰 종목입니다." : "거래대금은 해당 거래일 값, 시가총액은 조회 시점 제공값의 합계입니다. 대표 종목은 제공 시가총액이 가장 큰 종목입니다."} 업종은 <a href={data.reconstruction?.classification_source ?? data.source_url} target="_blank" rel="noreferrer">TradingView 분류</a>에 2026-10-24 확인한 사업 분류를 보정했습니다. 정유·정유 지주에는 S-OIL·SK이노베이션·GS·HD현대를 포함하고, 석유화학·석유제품·발전은 구분합니다. 분류 근거는 구성 종목에서 확인할 수 있습니다. 과거 날짜에도 이 보정 분류를 적용하며 당시 공식 편입 목록을 뜻하지 않습니다. {data.archived ? "표시 가격은 해당 거래일의 저장 기록입니다." : "새로고침은 국내 전체 목록을 원본에서 다시 조회합니다."}</p>
    </>}
  </main>;
}
