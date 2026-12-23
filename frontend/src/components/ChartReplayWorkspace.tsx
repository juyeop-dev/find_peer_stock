import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { alignReplayDates, hasOHLC, initialReplaySettings, restoreReplaySettings, serializeReplaySettings,
  REPLAY_PRESET, replayDelayed, replayLimit, replayRange, replayReturns, replayToday, replayYearStart } from "../dataClient/chartReplay";
import type { ReplaySelection, ReplaySettings as Settings } from "../dataClient/chartReplay";
import { invalidateReplayCheck } from "../dataClient/chartReplayClient";
import { MobileDetails } from "./MobileLayout";
import { ReplayCharts } from "./ReplayCharts";
import { ReplaySelectionEditor } from "./ReplaySelectionEditor";
import { ReplayToolbar } from "./ReplayToolbar";
import { ReplayTransport } from "./ReplayTransport";
import { useReplayMarket, useReplayPeer } from "./useReplayMarkets";
import "../styles/chartReplay.css";

export function ChartReplayWorkspace({ ticker, name, exchange, active = true }: { ticker?: string; name?: string; exchange?: string; active?: boolean }) {
  const storageKey = `stock-peer:replay:v1:${ticker ?? "markets"}`;
  const [settings, setSettings] = useState(() => {
    const fallback = initialReplaySettings(ticker, name, exchange);
    try { return restoreReplaySettings(localStorage.getItem(storageKey), fallback, Boolean(ticker)); }
    catch { return fallback; }
  });
  const [playing, setPlaying] = useState(false), [expanded, setExpanded] = useState(false), [fit, setFit] = useState(0);
  const [retry, setRetry] = useState([0, 0]), [notice, setNotice] = useState("");
  const { peerPending, peerStatus, clearPeerStatus } = useReplayPeer(ticker, active, settings, setSettings);
  const root = useRef<HTMLElement>(null);
  const first = useReplayMarket(settings.selections[0], retry[0], active && !playing);
  const second = useReplayMarket(settings.selections[1], retry[1], active && !playing);
  const markets = useMemo(() => [first.market, second.market], [first.market, second.market]);
  // Follow the date across midnight only for windows that were open through today.
  const today = replayToday();
  const yearStart = useMemo(() => settings.yearToDate && first.market && second.market
    ? replayYearStart(today, first.market, second.market) : undefined, [settings.yearToDate, today, first.market, second.market]);
  const currentDay = useRef(today);
  useEffect(() => {
    if (!active || playing || settings.count !== null) return;
    const end = today, previous = currentDay.current;
    const advance = end > previous;
    currentDay.current = end;
    if (!settings.selections.some(row => (advance && row.end === previous) || (yearStart && row.start !== yearStart))) return;
    setSettings(value => ({ ...value, selections: value.selections.map(row =>
      ({ ...row, start: yearStart ?? row.start, end: advance && row.end === previous ? end : row.end })) }));
  }, [today, yearStart, active, playing, settings.selections, settings.count]);
  const [selectionA, selectionB] = settings.selections;
  const throughToday = settings.selections.every(row => row.end === today);
  const calendarAligned = selectionA.start === selectionB.start && selectionA.end === selectionB.end;
  const selectedRanges = useMemo(() => settings.selections.map((selection, i) => replayRange(markets[i]?.bars ?? [], selection.start, selection.end)), [markets, settings.selections]);
  const ranges = useMemo(() => calendarAligned ? alignReplayDates(selectedRanges[0], selectedRanges[1]) : selectedRanges, [calendarAligned, selectedRanges]);
  const errors = [first, second].map((row, i) => !settings.selections[i].ticker ? "비교할 종목을 선택해 주세요." : row.error ?? (!row.loading && selectedRanges[i].length < (calendarAligned || throughToday ? 1 : 2) ? "선택 기간의 거래일이 부족합니다. 제공 범위를 확인해 주세요." : ""));
  const missingCommonDates = calendarAligned && !first.loading && !second.loading && errors.every(error => !error) && !ranges[0].length;
  const ready = !first.loading && !second.loading && errors.every(error => !error) && !missingCommonDates;
  // Slice the shorter series at its actual end, without inventing a price.
  const maximum = ready ? replayLimit(ranges, calendarAligned, throughToday) : 1;
  // A newly applied selection opens its whole available comparison period.
  // Keep that intent while either market is still loading.
  const count = Math.min(settings.count ?? maximum, maximum);
  const candleAvailable = selectedRanges.every(rows => rows.length > 0 && rows.every(hasOHLC));
  const patch = useCallback((value: Partial<Settings>) => {
    setSettings(previous => ({ ...previous, ...value }));
    setNotice("");
  }, []);
  useEffect(() => { if (!active) { setPlaying(false); setExpanded(false); } }, [active]);
  useEffect(() => {
    if (!expanded) return;
    const previous = document.activeElement as HTMLElement | null, overflow = document.body.style.overflow;
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpanded(false);
      if (event.key === "Tab") {
        const nodes = root.current?.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),select:not([disabled]),a[href]');
        const start = nodes?.[0], end = nodes?.[nodes.length - 1];
        if (event.shiftKey && (document.activeElement === start || document.activeElement === root.current)) { event.preventDefault(); end?.focus(); }
        else if (!event.shiftKey && document.activeElement === end) { event.preventDefault(); start?.focus(); }
      }
    };
    document.body.style.overflow = "hidden"; document.addEventListener("keydown", keydown); root.current?.focus();
    return () => { document.body.style.overflow = overflow; document.removeEventListener("keydown", keydown); if (previous?.isConnected) previous.focus(); };
  }, [expanded]);

  function select(index: number, selection: ReplaySelection) {
    setPlaying(false);
    const selections = settings.selections.map((row, i) => i === index ? selection : row);
    if (index === 0 && settings.autoPeer) selections[1] = { ticker: "", name: "비교 종목 선택", start: selection.start, end: selection.end };
    patch({ selections, yearToDate: false, count: null, autoPeer: index === 1 ? false : settings.autoPeer, peerReason: undefined });
    clearPeerStatus();
    setFit(value => value + 1);
  }
  function followLatest() {
    const end = replayToday();
    setPlaying(false);
    patch({ selections: settings.selections.map(row => ({ ...row, end })), count: null });
    setFit(value => value + 1);
  }
  function save() {
    try {
      localStorage.setItem(storageKey, serializeReplaySettings(settings));
      setNotice(settings.count === null && settings.selections.some(row => row.end === replayToday())
        ? "설정을 저장했습니다. 오늘까지 선택한 차트는 다음에 열어도 최신 봉을 따라갑니다."
        : "종목·기간·차트 설정과 재생 위치를 이 브라우저에 저장했습니다.");
    }
    catch { setNotice("브라우저 저장 공간에 접근할 수 없습니다. 현재 화면은 계속 사용할 수 있습니다."); }
  }
  return <section ref={root} tabIndex={-1} className={`semiPanel chartReplayWorkspace${expanded ? " replayExpanded" : ""}`} role={expanded ? "dialog" : undefined} aria-modal={expanded ? true : undefined} aria-label="차트 리플레이 작업 공간">
    <div className="replayHeading"><div><p className="eyebrow">CHART WORKSPACE</p><h2>차트 비교 · 리플레이</h2><p>{ticker ? "비슷한 종목의 같은 기간 수익률을 겹쳐 비교하세요." : "같은 날짜의 시장 수익률을 겹쳐 비교할 수 있습니다."}</p></div><div className="replayHeadingActions"><button type="button" disabled={!ready} onClick={save}>설정 저장</button><button type="button" aria-pressed={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? "크게 보기 닫기" : "크게 보기"}</button></div></div>
    <ReplayToolbar settings={settings} patch={patch} candleAvailable={candleAvailable} fit={() => setFit(value => value + 1)} />
    <MobileDetails label={`종목과 기간 · ${settings.selections.map(item => item.name).join(" / ")}`}>
    <div className="replaySelections">{settings.selections.map((selection, index) => <ReplaySelectionEditor key={index} selection={selection} index={index} onApply={value => select(index, value)} />)}</div>
    </MobileDetails>
    {(peerStatus || settings.peerReason) && <p className="replayNotice" role="status" data-peer-reason>{peerStatus || `비교 종목 선정: ${settings.peerReason}`}</p>}
    <MobileDetails label="비교 예시">
    <div className="replayPreset">{!ticker && <button type="button" onClick={() => { setPlaying(false); patch(initialReplaySettings()); setFit(value => value + 1); }}>코스피 · 금 기본 비교</button>}<button type="button" onClick={() => { setPlaying(false); patch({ selections: REPLAY_PRESET.map(row => ({ ...row })), count: 25, yearToDate: false, autoPeer: false, peerReason: undefined }); clearPeerStatus(); setFit(value => value + 1); }}>예시: 코스피 2022 ↔ 금 2024</button></div>
    </MobileDetails>
    <ReplayTransport settings={settings} ready={ready} count={count} maximum={maximum} playing={playing}
      setPlaying={setPlaying} patch={patch} today={today} followLatest={followLatest} />
    {notice && <p className="replayNotice" role="status">{notice}</p>}
    {missingCommonDates && <p className="replayNotice" role="alert">공통 거래일이 없습니다. 비교 기간을 확인해 주세요.</p>}
    <div className="replayReadouts">{[first, second].map((row, index) => {
      const visible = ranges[index].slice(0, ready ? count : 0), bar = visible.at(-1), change = replayReturns(visible).at(-1)?.value;
      const market = row.market;
      const last = market?.bars.at(-1)?.date;
      const delayed = last && replayDelayed(last, today, Boolean(row.retired));
      const retryMarket = () => {
        const { ticker, exchange } = settings.selections[index];
        invalidateReplayCheck(ticker, exchange);
        setPlaying(false);
        setRetry(values => values.map((v, i) => i === index ? v + 1 : v));
      };
      return <div key={index} className={`replayReadout replayReadout${index}`} data-replay-series={index} data-visible-bars={visible.length} data-visible-date={bar?.date ?? ""}>
        <div><strong>{index === 0 ? "A" : "B"} · {settings.selections[index].name}</strong><span>{settings.selections[index].ticker}</span></div>
        {row.loading || index === 1 && peerPending ? <p role="status">{index === 1 && peerPending ? "비슷한 종목을 확인하고 있습니다…" : "저장된 가격을 불러오는 중…"}</p> : errors[index] ? <p role="alert">{errors[index]} {settings.selections[index].ticker && <button type="button" onClick={retryMarket}>다시 조회</button>}</p> : <>
          <div className="replayReadoutValue"><time>{bar?.date ?? "—"}</time><strong>{bar?.close.toLocaleString("ko-KR", { maximumFractionDigits: 2 }) ?? "—"} <small>{row.market?.ticker === "^KS11" ? "pt" : row.market?.currency}</small></strong><span className={change !== undefined && change < 0 ? "negative" : "positive"}>{change === undefined ? "—" : `${change >= 0 ? "+" : ""}${change.toFixed(2)}%`}</span></div>
          {bar && hasOHLC(bar) && <p className="replayOHLC">시 {bar.open!.toFixed(2)} · 고 {bar.high!.toFixed(2)} · 저 {bar.low!.toFixed(2)} · 종 {bar.close.toFixed(2)}</p>}
        </>}
        {market && <p className="replaySource">제공 범위 {market.bars[0].date} ~ {market.bars.at(-1)!.date} · {market.source}{market.bars.every(hasOHLC) ? " · 실제 OHLC" : " · 종가 자료"} · {market.basis === "adjusted" ? "수정종가" : "종가"} 기준 수익률</p>}
        {market && <div className="replayFreshness" role="status">
          <span>최종 거래일 {last} · {row.retired ? "거래 종료" : market.checkedAt
            ? `마지막 조회 ${new Date(market.checkedAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })} (한국 시간)` : "확인 시각 없음"}</span>
          {market.warning && <strong>{market.warning}</strong>}
          {delayed && <strong>자료 지연 또는 현지 휴장 가능성이 있습니다.</strong>}
          {row.refreshing ? <span>갱신 확인 중…</span> : (market.warning || delayed) &&
            <button type="button" onClick={retryMarket}>다시 조회</button>}
        </div>}
      </div>;
    })}</div>
    <ReplayCharts markets={markets} native={selectedRanges} ranges={ready ? ranges : [[], []]} count={ready ? count : 0} overlay={settings.overlay} calendarAligned={calendarAligned} kind={candleAvailable ? settings.kind : "line"} interval={settings.interval} average={settings.average} volume={settings.volume} logarithmic={settings.logarithmic} fit={fit} />
    <p className="replayFootnote">{calendarAligned
      ? "첫 공통 거래일부터 공통 거래일의 수익률을 비교합니다. 한쪽 자료가 먼저 끝나면 다른 쪽은 최신 거래일까지 표시합니다."
      : throughToday
        ? "각 기간의 첫 거래일부터 경과 거래일 수를 맞춥니다. 짧은 쪽이 끝나도 다른 쪽은 최신 거래일까지 표시합니다."
        : "각 기간의 첫 거래일부터 경과 거래일 수를 맞추고 짧은 기간의 마지막 거래일에서 함께 멈춥니다."} 주·월봉과 MA 20은 각 시장의 거래일로 계산합니다. 수익률은 위에 표시된 가격 기준을 사용하며 환율은 반영하지 않습니다.{settings.selections.some(row => row.ticker === "GC=F") && " 금은 GC=F 연속선물로 계약 교체의 영향을 받습니다."}</p>
    {settings.overlay && !calendarAligned && <p className="replayFootnote">수익률 겹쳐 보기는 일봉 기준입니다. 가로축의 1봉은 각 기간의 첫 거래일입니다.</p>}
  </section>;
}
