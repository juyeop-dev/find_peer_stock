import type { SiteIndex, StockSummary } from "./types";
import type { NewHighIndex, NewHighReport } from "./newHighTypes";
import type { TurnoverIndex, TurnoverReport } from "./turnoverTypes";
import type { SemiconductorData } from "./semiconductorTypes";
import type { CreditData } from "./creditTypes";
import type { CalendarHistory, HistoryKind } from "./calendarHistory";
import { applyHighIndex, applyIndex, applySemiconductor, applySummary, applyTurnoverIndex, liveDetailFor, liveQuoteFor, liveReportFor, refreshDetails, refreshQuotes, refreshScan, requestOriginal } from "./liveStockDataClient";
import { refreshStockHistory } from "./stockHistoryClient";
import { getStockInformation } from "./stockInformationClient";
import { calendarPart } from "./snapshotCache";
let refreshedCredit: CreditData | null = null;

function assetUrl(path: string): string {
  const cleanBase = import.meta.env.BASE_URL.replace(/\/$/, "");
  const cleanPath = path.replace(/^\//, "");
  return `${cleanBase}/${cleanPath}?t=${Date.now()}`;
}

async function fetchJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener("abort", abort, { once: true });
  let timedOut = false;
  const timeout = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 20_000);

  try {
    const day = path.match(/^data\/(?:new-highs|turnover)\/[^/]+\/(?:\d{4}_\d{2}\/)?(\d{4}-\d{2}-\d{2})\.json$/)?.[1];
    const compressed = day !== undefined && day < "2026-11-01"
      || /^data\/(?:new-highs|turnover)\/history\/[^/]+\/\d{4}\.json$/.test(path)
      || path.startsWith("data/calendar-stocks/") || path === "data/semiconductor/index.json";
    const options = {
      cache: "no-store",
      signal: controller.signal,
      headers: { Accept: "application/json" }
    } satisfies RequestInit;
    let response = await fetch(assetUrl(compressed ? `${path}.gz` : path), options);
    if (compressed && response.status === 404) response = await fetch(assetUrl(path), options);
    if (!response.ok) {
      throw new Error(`데이터를 불러오지 못했습니다. (${response.status})`);
    }
    if (compressed) {
      const bytes = await response.arrayBuffer();
      const magic = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
      const body = magic[0] === 0x1f && magic[1] === 0x8b
        ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text()
        : new TextDecoder().decode(bytes);
      return JSON.parse(body) as T;
    }
    return await response.json() as T;
  } catch (error: unknown) {
    if (timedOut) throw new Error("데이터 응답이 지연되고 있습니다. 잠시 후 자동으로 다시 확인합니다.");
    throw error;
  } finally {
    window.clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
  }
}

export async function getSiteIndex(signal?: AbortSignal, fromSource = false, current?: SiteIndex | null): Promise<SiteIndex> {
  const base = fromSource && current ? current : await fetchJson<SiteIndex>("data/index.json", signal);
  const metadata = fromSource ? await refreshQuotes(base.stocks.filter(stock => stock.is_target), signal) : {};
  return { ...applyIndex(base), ...metadata };
}

export async function getStockSummary(ticker: string, signal?: AbortSignal, fromSource = false, current?: StockSummary | null): Promise<StockSummary> {
  const base = fromSource && current ? current : await fetchJson<StockSummary>(`data/stocks/${encodeURIComponent(ticker)}.json`, signal);
  const metadata = fromSource ? await refreshQuotes([{ ticker }, ...base.peer_groups.flatMap(group => group.peers.map(peer => ({ ticker: peer.company.ticker })))], signal) : {};
  if (fromSource) {
    try { await getStockInformation(ticker, undefined, signal, true); }
    catch (error) {
      if (signal?.aborted) throw error;
      Object.assign(metadata, {refresh_warning: "일부 기업 정보·실적 조회에 실패해 이전 자료를 유지합니다."});
    }
    try { await refreshStockHistory(ticker, undefined, signal); }
    catch (error) {
      if (signal?.aborted) throw error;
      Object.assign(metadata, { refresh_warning: `${"refresh_warning" in metadata && metadata.refresh_warning ? metadata.refresh_warning + " " : ""}일봉 조회에 실패해 이전 차트를 유지합니다.` });
    }
  }
  return { ...applySummary(base), ...metadata };
}

export function getMarketIndex<K extends HistoryKind>(kind: K, market: string, signal?: AbortSignal, force = false) {
  type Index = K extends "new-highs" ? NewHighIndex : TurnoverIndex;
  const legacy = () => fetchJson<Index>(`data/${kind}/index.json`, signal);
  return market ? calendarPart(market, `${kind}/${market}.json.gz`, legacy, signal, force) : legacy();
}

export async function getNewHighIndex(signal?: AbortSignal, fromSource = false, current?: NewHighIndex | null, market?: string): Promise<NewHighIndex> {
  const base = fromSource && current ? current : await getMarketIndex("new-highs", market ?? "", signal, fromSource);
  const scope = base.markets.some(item => item.id === market) ? market! : "korea";
  if (fromSource) await refreshScan("new-highs", scope, signal);
  return market ? applyHighIndex(base, scope) : base;
}

export async function getNewHighReport(market: string, date: string, signal?: AbortSignal, fromSource = false): Promise<NewHighReport> {
  const scan = liveReportFor("new-highs", market, date) as NewHighReport | null;
  // A manual scan can precede publication. Preserve dated caps for listings
  // already archived without treating intraday valuations as closing values.
  const archived = await fetchJson<NewHighReport>(
    `data/new-highs/${encodeURIComponent(market)}/${encodeURIComponent(date)}.json`, signal
  ).catch(error => {
    if (!scan || signal?.aborted) throw error;
    return scan;
  });
  const base = scan ?? archived;
  const recorded = new Map(archived.market === market && archived.date === date
    ? archived.entries.map(row => [row.exchange + ":" + row.ticker, row.session_cap] as const) : []);
  const metadata = fromSource && base.entries.length ? await refreshQuotes(base.entries, signal) : {};
  const entries = base.entries.map(entry => {
    const sessionCap = recorded.get(entry.exchange + ":" + entry.ticker);
    const live = liveQuoteFor(entry.ticker);
    const fresh = live?.market_cap && live.market_cap > 0 && live.market_cap_currency &&
      (!entry.market_cap_fetched_at || Date.parse(live.fetched_at) >= Date.parse(entry.market_cap_fetched_at));
    return { ...entry, name: live?.name ?? entry.name,
      ...(sessionCap?.date === date ? { session_cap: sessionCap } : {}), ...(fresh ? {
      market_cap: live.market_cap, market_cap_currency: live.market_cap_currency,
      market_cap_usd: live.market_cap_usd, market_cap_fetched_at: live.fetched_at, market_cap_source: live.source,
    } : {}) };
  });
  return { ...base, entries, ...metadata };
}

export async function getTurnoverIndex(signal?: AbortSignal, fromSource = false, current?: TurnoverIndex | null, market?: string): Promise<TurnoverIndex> {
  const base = fromSource && current && market !== "korea" ? current : await getMarketIndex("turnover", market ?? "", signal, fromSource);
  const scope = base.markets.some(item => item.id === market) ? market! : "korea";
  // The Korean calendar is a completed regular-session archive. A current
  // scanner result would replace its close ranking with an intraday list.
  if (scope === "korea") return base;
  if (fromSource) await refreshScan("turnover", scope, signal);
  return market ? applyTurnoverIndex(base, scope) : base;
}

export async function getTurnoverReport(market: string, date: string, signal?: AbortSignal, fromSource = false): Promise<TurnoverReport> {
  const month = date.slice(0, 7).replace("-", "_");
  if (market === "korea") return fetchJson<TurnoverReport>(`data/turnover/korea/${month}/${encodeURIComponent(date)}.json`, signal);
  const base = liveReportFor("turnover", market, date) as TurnoverReport | null ?? await fetchJson<TurnoverReport>(
    `data/turnover/${encodeURIComponent(market)}/${month}/${encodeURIComponent(date)}.json`, signal
  );
  const metadata = fromSource && base.entries.length ? await refreshQuotes(base.entries, signal) : {};
  return { ...base, entries: base.entries.map(entry => ({ ...entry, name: liveQuoteFor(entry.ticker)?.name ?? entry.name })), ...metadata };
}

export async function getSemiconductorData(signal?: AbortSignal, fromSource = false, current?: SemiconductorData | null, tickers?: string[]): Promise<SemiconductorData> {
  const base = fromSource && current ? current : await fetchJson<SemiconductorData>("data/semiconductor/index.json", signal);
  const metadata = fromSource ? await refreshDetails(base.stocks.filter(stock => !tickers || tickers.includes(stock.ticker)), signal) : {};
  if (fromSource && tickers?.length === 1) {
    const ticker = tickers[0];
    const exchange = base.stocks.find(stock => stock.ticker === ticker)?.market;
    const [information, chart] = await Promise.allSettled([
      getStockInformation(ticker, exchange, signal, true),
      refreshStockHistory(ticker, exchange, signal),
    ]);
    signal?.throwIfAborted();
    const warnings = ["refresh_warning" in metadata ? metadata.refresh_warning : undefined];
    if (information.status === "rejected") warnings.push("일부 기업 정보·실적 조회에 실패해 이전 자료를 유지합니다.");
    if (chart.status === "rejected") warnings.push("정규장 종가 조회에 실패해 이전 차트를 유지합니다.");
    Object.assign(metadata, { refresh_warning: warnings.filter(Boolean).join(" ") || undefined });
  }
  return { ...applySemiconductor(base), ...metadata };
}

async function fetchCreditSnapshot(signal?: AbortSignal): Promise<CreditData> {
  if (window.location.origin === "https://juyeop-dev.github.io") {
    // Read the saved archive as soon as collection finishes, even while Pages is still building.
    const url = "https://raw.githubusercontent.com/juyeop-dev/find_peer_stock/main/data/credit/index.json";
    const timeout = AbortSignal.timeout(5_000);
    try {
      const response = await fetch(`${url}?t=${Date.now()}`, {
        cache: "no-store", signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (response.ok) {
        const snapshot = await response.json() as CreditData;
        if (snapshot.latest_date && snapshot.history?.at(-1)?.date === snapshot.latest_date) return snapshot;
      }
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  return fetchJson<CreditData>("data/credit/index.json", signal);
}

export async function getCreditData(signal?: AbortSignal, fromSource = false, current?: CreditData | null): Promise<CreditData> {
  const snapshot = await fetchCreditSnapshot(signal).catch(error => {
    if (fromSource && current && !signal?.aborted) return current;
    throw error;
  });
  // Keep newer observations visible if the archive falls back to an older Pages build.
  const latest = [current, refreshedCredit].reduce<CreditData>((base, candidate) => {
    if (!candidate) return base;
    if (candidate.latest_date > base.latest_date || (candidate.latest_date === base.latest_date
      && Date.parse(candidate.source_fetched_at ?? candidate.generated_at) > Date.parse(base.source_fetched_at ?? base.generated_at))) return candidate;
    return base;
  }, snapshot);
  const base = { ...latest, refresh_warning: undefined };
  if (!fromSource) return base;
  try {
    const fresh = await requestOriginal<{ fetched_at: string; history: CreditData["history"] }>({ kind: "credit" }, signal);
    const byDate = new Map([...base.history, ...fresh.history].map(point => [point.date, point]));
    const history = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
    refreshedCredit = { ...base, history, latest_date: history.at(-1)!.date, source_fetched_at: fresh.fetched_at };
    return refreshedCredit;
  } catch (error) {
    if (signal?.aborted) throw error;
    return { ...base, refresh_warning: "금융투자협회 원본 조회에 실패했습니다. 확인된 최신 자료를 표시합니다." };
  }
}

export async function getCalendarHistory(kind: HistoryKind, market: string, year: string, signal?: AbortSignal, force = false): Promise<CalendarHistory> {
  const path = `${kind}/history/${encodeURIComponent(market)}/${encodeURIComponent(year)}.json`;
  return calendarPart(market, path+".gz", () => fetchJson<CalendarHistory>("data/"+path, signal), signal, force);
}

export interface CalendarStockPrices {
  market: string;
  ticker: string;
  history: { date: string; close: number; currency: string }[];
}

export async function getCalendarStockPrices(market: string, ticker: string, signal?: AbortSignal): Promise<CalendarStockPrices> {
  const fresh = liveDetailFor(ticker);
  if (fresh?.history) return { market, ticker, history: fresh.history.map(point => ({ ...point, currency: fresh.quote.currency })) };
  const filename = encodeURIComponent(ticker).replaceAll("%", "~");
  return fetchJson<CalendarStockPrices>(`data/calendar-stocks/${encodeURIComponent(market)}/${filename}.json`, signal);
}
