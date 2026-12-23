import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { getChartSymbols, similarChartSymbols } from "../dataClient/chartComparisonClient";
import { replayRange, type ReplayMarket, type ReplaySelection, type ReplaySettings } from "../dataClient/chartReplay";
import { getReplayMarket, REPLAY_REFRESH_MS } from "../dataClient/chartReplayClient";
import { finalStockSession } from "../../../shared/verified-stock-history.mjs";
import { classifiedSectorStock } from "../dataClient/sectorRankings";

export function useReplayMarket(selection: ReplaySelection, retry: number, enabled: boolean) {
  const [result, setResult] = useState<{ market?: ReplayMarket; error?: string; loading: boolean; refreshing?: boolean }>({ loading: true });
  useEffect(() => {
    if (!enabled) return;
    const { ticker, name, exchange, start } = selection;
    if (!ticker) { setResult({ loading: false }); return; }
    const controller = new AbortController();
    let pending = false;
    async function refresh() {
      if (pending || document.hidden) return;
      pending = true;
      setResult(previous => ({ ...previous, refreshing: true }));
      try {
        const market = await getReplayMarket(ticker, name, exchange, controller.signal, start);
        if (!controller.signal.aborted) setResult({ market, loading: false });
      } catch (error) {
        if (!controller.signal.aborted) setResult(previous => previous.market?.ticker === ticker
          ? { market: { ...previous.market, warning: "갱신 실패로 마지막 확인 자료를 표시합니다." }, loading: false }
          : { error: (error as Error).message, loading: false });
      } finally { pending = false; }
    }
    setResult(previous => previous.market?.ticker === ticker ? previous : { loading: true });
    void refresh();
    const poll = !finalStockSession(ticker);
    const timer = poll ? window.setInterval(refresh, REPLAY_REFRESH_MS) : undefined;
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [selection.ticker, selection.name, selection.exchange, selection.start, retry, enabled]);
  // Do not flash a previously selected symbol while the next effect loads.
  const market = result.market;
  const visible: typeof result = market && market.ticker !== selection.ticker ? { loading: true } : result;
  return { ...visible, refreshing: enabled && visible.refreshing, retired: Boolean(visible.market && finalStockSession(visible.market.ticker)) };
}

export function useReplayPeer(ticker: string | undefined, active: boolean, settings: ReplaySettings,
  setSettings: Dispatch<SetStateAction<ReplaySettings>>) {
  const [peerStatus, setPeerStatus] = useState("");
  const comparisonBase = settings.selections[0], comparisonTicker = settings.selections[1].ticker;
  const peerPending = Boolean(ticker && settings.autoPeer && !comparisonTicker && (!peerStatus || peerStatus.startsWith("사업")));
  useEffect(() => {
    if (!ticker || !active || !settings.autoPeer || comparisonTicker) return;
    const controller = new AbortController();
    setPeerStatus("사업·업종이 비슷한 종목의 가격 이력을 확인하고 있습니다…");
    void (async () => {
      const rows = (await getChartSymbols()).map(row => classifiedSectorStock({ ...row, sector: row.sector ?? "Unclassified", industry: row.industry ?? "Unclassified" }));
      for (const { symbol, reason } of similarChartSymbols(rows, comparisonBase.ticker)) {
        if (controller.signal.aborted) return;
        try {
          const market = await getReplayMarket(symbol.ticker, symbol.name, symbol.exchange, controller.signal, comparisonBase.start);
          if (replayRange(market.bars, comparisonBase.start, comparisonBase.end).length < 2) continue;
          if (controller.signal.aborted) return;
          setPeerStatus("");
          setSettings(previous => previous.selections[1].ticker ? previous : { ...previous,
            selections: [previous.selections[0], { ticker: symbol.ticker, name: symbol.name, exchange: symbol.exchange,
              start: previous.selections[0].start, end: previous.selections[0].end }], peerReason: reason });
          return;
        } catch { if (controller.signal.aborted) return; }
      }
      if (!controller.signal.aborted) setPeerStatus("비교 기간의 이력이 있는 유사 종목을 찾지 못했습니다. B에서 비교할 종목을 직접 선택해 주세요.");
    })().catch(() => { if (!controller.signal.aborted) setPeerStatus("유사 종목 목록을 불러오지 못했습니다. B에서 티커를 직접 입력해 비교할 수 있습니다."); });
    return () => controller.abort();
  }, [ticker, active, settings.autoPeer, comparisonBase, comparisonTicker]);
  return { peerPending, peerStatus, clearPeerStatus: () => setPeerStatus("") };
}
