import type { SemiconductorPrice } from "./semiconductorTypes";
import { liveDetailFor, requestOriginal } from "./liveStockDataClient";
import { expandPriceArchive } from "./priceArchive";
import { applyVerifiedStockHistory, finalStockSession } from "../../../shared/verified-stock-history.mjs";

export interface StockHistory {
  ticker: string; currency: string; source: string; fetched_at?: string; first_trade_date?: string | null;
  history: SemiconductorPrice[]; warning?: string; return_basis?: "close";
  unfinished_session?: string;
  last_trading_date?: string;
  verified_close_source?: string;
  unmerged_archive?: Omit<StockHistory, "unmerged_archive">;
  sector_quotes?: [date: string, close: number][];
  prior_snapshots?: {ticker: string; currency: string; source: string; fetched_at?: string; complete_history?: boolean; prices: [string, number, number][]}[];
}
type RelativePeriod = 7 | 30 | 90 | 180 | `${number}y`;
export type ChartPeriod = RelativePeriod | "all";
type HistoryPeriod = RelativePeriod | `since${number}` | "since2024H2";

function historyYearSpan(history: SemiconductorPrice[]): number {
  return history.length ? Number(history.at(-1)!.date.slice(0, 4)) - Number(history[0].date.slice(0, 4)) : 0;
}
export function availableChartPeriods(history: SemiconductorPrice[]): ChartPeriod[] {
  const periods: ChartPeriod[] = [7, 30, 90, 180];
  if (!history.length) return periods;
  const span = historyYearSpan(history);
  if (span > 1) periods.push("1y");
  if (span > 3) periods.push("3y");
  for (let years = 5; years < span; years += 5) periods.push(`${years}y`);
  periods.push("all");
  return periods;
}
export function chartPeriodLabel(period: ChartPeriod, history: SemiconductorPrice[]): string {
  if (typeof period === "number") return `${period}일`;
  const years = period === "all" ? historyYearSpan(history) : Number(period.slice(0, -1));
  return years ? `${years}년 전` : "전체";
}
export function chartStart(end: string, period: HistoryPeriod): string {
  if (period === "since2024H2") return "2024-07-01";
  if (typeof period === "string" && period.startsWith("since")) return `${period.slice(5)}-01-01`;
  const day = new Date(`${end}T12:00:00Z`);
  if (typeof period === "number") day.setUTCDate(day.getUTCDate() - period);
  else {
    const month = day.getUTCMonth();
    day.setUTCFullYear(day.getUTCFullYear() - Number(period.slice(0, -1)));
    if (day.getUTCMonth() !== month) day.setUTCDate(0); // Feb 29 -> Feb 28.
  }
  return day.toISOString().slice(0, 10);
}
export function historyRange(history: SemiconductorPrice[], period: HistoryPeriod | "all"): SemiconductorPrice[] {
  if (!history.length || period === "all") return history;
  const start = chartStart(history.at(-1)!.date, period);
  const anchor = [...history].reverse().find(point => point.date <= start)?.date ?? history[0].date;
  return history.filter(point => point.date >= anchor);
}
export function yearCovered(history: SemiconductorPrice[]): boolean {
  return history.length >= 2 && history[0].date <= chartStart(history.at(-1)!.date, "1y");
}
export const STOCK_HISTORY_POLL_MS = 5 * 60_000;
const histories = new Map<string, StockHistory>();
const liveChecks = new Map<string, number>();
const insufficient = "제공처에서 최근 1년 전체 일봉을 확인하지 못했습니다. 확인된 기간만 표시합니다.";

function validate(value: StockHistory, ticker: string): StockHistory {
  if (value?.ticker?.toUpperCase() !== ticker.toUpperCase() || !value.currency || !Array.isArray(value.history) || value.history.length < 2) throw new Error("종목 일봉을 확인할 수 없습니다.");
  let previous = "";
  for (const point of value.history) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(point.date) || point.date <= previous || !Number.isFinite(point.close) || point.close <= 0) throw new Error("일봉 날짜 또는 가격이 올바르지 않습니다.");
    previous = point.date;
  }
  return value;
}
export async function getPublishedStockHistory(ticker: string, signal?: AbortSignal): Promise<StockHistory> {
  const filename = encodeURIComponent(ticker.toUpperCase()).replaceAll("%", "~");
  const options: RequestInit = { signal, cache: "no-store", headers: { Accept: "application/json" } };
  let response = await fetch(`${import.meta.env.BASE_URL}data/stock-history/${filename}.delta-v2.json.gz?t=${Date.now()}`, options);
  if (response.status === 404) response = await fetch(`${import.meta.env.BASE_URL}data/stock-history/${filename}.delta-v1.json.gz?t=${Date.now()}`, options);
  if (response.status === 404) response = await fetch(`${import.meta.env.BASE_URL}data/stock-history/${filename}.json.gz?t=${Date.now()}`, options);
  if (response.status === 404) response = await fetch(`${import.meta.env.BASE_URL}data/stock-history/${filename}.json?t=${Date.now()}`, options);
  if (!response.ok) throw new Error("저장된 일봉 없음");
  const packed = expandPriceArchive(await readHistoryJson(response)) as {ticker: string; currency: string; source: string; prices: [string, number, number][]};
  return validate(applyVerifiedStockHistory({
    ...packed, history: packed.prices.map(([date, close, adjusted_close]) => ({ date, close, adjusted_close, volume: null })),
  }), ticker);
}

async function readHistoryJson(response: Response): Promise<unknown> {
  const bytes = await response.arrayBuffer();
  const magic = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  const body = magic[0] === 0x1f && magic[1] === 0x8b
    ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text()
    : new TextDecoder().decode(bytes);
  return JSON.parse(body);
}

export async function getConfirmedRecentCloses(ticker: string, signal?: AbortSignal): Promise<StockHistory | undefined> {
  if (typeof window === "undefined" || window.location.origin !== "https://juyeop-dev.github.io") return;
  const shard = (ticker.charCodeAt(0) & 15).toString(16);
  const timeout = AbortSignal.timeout(6000);
  const response = await fetch(`https://raw.githubusercontent.com/juyeop-dev/find_peer_stock/main/data/stock-daily-closes/${shard}.json.gz`,
    { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!response.ok) return;
  const values = await readHistoryJson(response) as Record<string, { currency: string; closes: [string, number][] }>;
  const item = values[ticker];
  if (!item) return;
  return validate({ ticker, currency: item.currency, source: "Yahoo Finance daily chart (spark)", return_basis: "close",
    history: item.closes.map(([date, close]) => ({ date, close, adjusted_close: close, volume: null })) }, ticker);
}
export function retainHistoricalPrices(previous: StockHistory | undefined, fresh: StockHistory): StockHistory {
  if (!previous || previous.ticker !== fresh.ticker || previous.currency !== fresh.currency) return fresh;
  const previousHistory = previous.history.filter(point => point.date !== fresh.unfinished_session);
  const previousEnd = previousHistory.at(-1)?.date;
  const freshEnd = fresh.history.at(-1)!.date;
  if (previousEnd && freshEnd < previousEnd) return { ...previous, history: previousHistory };
  // A close-only feed cannot establish adjustment factors. Guard even when
  // the entire archive overlaps, before the full-replacement fast path.
  if (fresh.return_basis === "close" && previousHistory.some(p => p.adjusted_close !== p.close)) {
    return { ...previous, history: previousHistory,
      warning: "최신 수정종가 확인 대기 중입니다. 기존 수정종가와 수익률을 유지합니다." };
  }
  const archive = previous.unmerged_archive ?? previous;
  const archivedHistory = archive.history.filter(point => point.date !== fresh.unfinished_session);
  const freshDates = new Set(fresh.history.map(point => point.date));
  const retained = archivedHistory.filter(point => !freshDates.has(point.date));
  if (!retained.length) return fresh;
  const stored = new Map(archivedHistory.map(point => [point.date, point]));
  const archiveEnd = archivedHistory.at(-1)?.date;
  // The former terminal bar can be an intraday snapshot. Match the rest of
  // the overlap on the same adjustment basis before replacing that bar.
  const sameProvider = (source: string) => source.split(" · 검증된 저장 과거 이력")[0].replace(/ \(spark\)$/, "");
  const canCorrectLast = Boolean(archiveEnd && (freshEnd > archiveEnd || fresh.return_basis === "close")
    && sameProvider(archive.source) === sameProvider(fresh.source));
  const same = (a: number, b: number) => Math.abs(a - b) <= Math.max(.005, Math.max(Math.abs(a), Math.abs(b)) * 1e-5);
  const allOverlap = fresh.history.filter(point => stored.has(point.date));
  const overlap = canCorrectLast && allOverlap.length >= 4 ? allOverlap.filter(point => point.date !== archiveEnd) : allOverlap;
  const compatibleCloses = overlap.length >= 3 && overlap.every(point => same(stored.get(point.date)!.close, point.close));
  const compatibleAdjustments = compatibleCloses && overlap.every(point => {
    const old = stored.get(point.date)!;
    return same(old.adjusted_close ?? old.close, point.adjusted_close ?? point.close);
  });
  // The Spark archive can contain only closes while the full chart also returns
  // dividend-adjusted prices. Keep both ranges on the verified close basis.
  const closeOnly = compatibleCloses && (fresh.return_basis === "close" || (!compatibleAdjustments
    && archivedHistory.every(point => same(point.close, point.adjusted_close ?? point.close))));
  if (!compatibleAdjustments && !closeOnly) return {
    ...fresh, unmerged_archive: { ...archive, history: archivedHistory },
    warning: "최신 일봉을 표시합니다. 조정 기준이 다른 기존 이력은 저장 이력에서 확인할 수 있습니다.",
  };
  const history = [...retained, ...fresh.history].sort((a, b) => a.date.localeCompare(b.date));
  return { ...fresh, source: `${fresh.source} · 검증된 저장 과거 이력`,
    first_trade_date: fresh.first_trade_date ?? archive.first_trade_date,
    sector_quotes: fresh.sector_quotes ?? archive.sector_quotes, prior_snapshots: fresh.prior_snapshots ?? archive.prior_snapshots,
    return_basis: closeOnly ? "close" : fresh.return_basis ?? archive.return_basis,
    history: closeOnly ? history.map(point => ({ ...point, adjusted_close: point.close })) : history };
}
export async function getOriginalStockHistory(ticker: string, exchange?: string, signal?: AbortSignal): Promise<StockHistory> {
  const result = await requestOriginal<{ items: StockHistory[] }>({ kind: "history", stocks: [{ ticker, ...(exchange ? { exchange } : {}) }] }, signal);
  return validate(result.items[0], ticker);
}
export async function refreshStockHistory(ticker: string, exchange?: string, signal?: AbortSignal, onCached?: (value: StockHistory) => void): Promise<StockHistory> {
  const key = ticker.toUpperCase();
  if (finalStockSession(key)) {
    const cached = histories.get(key);
    const stored = cached && yearCovered(cached.history) ? cached : await getPublishedStockHistory(key, signal).catch(error => {
      if (signal?.aborted) throw error;
      return cached;
    });
    if (stored) {
      histories.set(key, stored);
      liveChecks.set(key, Date.now());
      onCached?.(stored);
      return stored;
    }
  }
  const fallback = Promise.all([
    histories.has(key) ? undefined : getPublishedStockHistory(ticker, signal).catch(() => undefined),
    getConfirmedRecentCloses(key, signal).catch(() => undefined),
  ]).then(([archived, confirmed]) => {
    const previous = histories.get(key) ?? archived;
    const end = previous?.history.at(-1);
    const lastConfirmed = confirmed?.history.at(-1);
    if (!signal?.aborted && confirmed && lastConfirmed && (!end || lastConfirmed.date >= end.date)) {
      onCached?.(retainHistoricalPrices(previous, confirmed));
    }
    return { archived, confirmed };
  });
  const [response, { archived, confirmed }] = await Promise.all([
    getOriginalStockHistory(key, exchange, signal)
      .then(history => ({ history, error: undefined })).catch((error: unknown) => ({ history: undefined, error })),
    fallback,
  ]);
  signal?.throwIfAborted();
  const previous = histories.get(key) ?? archived;
  const fresh = response.history ? retainHistoricalPrices(previous, response.history) : undefined;
  if (fresh) histories.set(key, fresh);
  const base = fresh ?? previous;
  const lastConfirmed = confirmed?.history.at(-1);
  const end = base?.history.at(-1);
  if (confirmed && lastConfirmed && (!end || lastConfirmed.date > end.date
    || (!fresh && lastConfirmed.date === end.date && lastConfirmed.close !== end.close))) {
    if (!fresh && previous) histories.set(key, previous);
    return retainHistoricalPrices(base, confirmed);
  }
  if (!fresh) throw response.error;
  liveChecks.set(key, Date.now());
  return fresh;
}
export async function getStockHistory(ticker: string, exchange?: string, signal?: AbortSignal, fromSource = false, initial?: StockHistory, onCached?: (value: StockHistory) => void): Promise<StockHistory> {
  if (fromSource) return refreshStockHistory(ticker, exchange, signal, onCached);
  const key = ticker.toUpperCase();
  const detail = liveDetailFor(ticker);
  let base = histories.get(key) ?? initial;
  if (!base && detail?.history?.length) {
    base = { ticker, currency: detail.quote.currency, source: "원본 일봉", fetched_at: detail.fetched_at, history: detail.history };
  }
  if (base) base = applyVerifiedStockHistory(base);
  // Inline peer/quote snapshots may still contain a shorter window. Consult
  // the durable archive before treating a fresh one-year snapshot as enough.
  const requestedStart = "1998-01-01";
  const expectedStart = base?.first_trade_date && base.first_trade_date > requestedStart ? base.first_trade_date : requestedStart;
  if (!base || (!histories.has(key) && base.history[0].date > expectedStart)) {
    try {
      const archived = await getPublishedStockHistory(ticker, signal);
      if (!base || archived.history[0].date < base.history[0].date) base = archived;
    } catch (error) { if (signal?.aborted) throw error; }
  }
  if (base && !signal?.aborted) {
    const cached = histories.get(key);
    if (cached && cached.history[0].date <= base.history[0].date
      && cached.history.at(-1)!.date >= base.history.at(-1)!.date
      && Date.parse(cached.fetched_at ?? "") >= Date.parse(base.fetched_at ?? "")) base = cached;
    histories.set(key, base);
    onCached?.(base);
  }
  const freshEnough = Date.now() - (liveChecks.get(key) ?? -Infinity) < STOCK_HISTORY_POLL_MS;
  const shortListing = Boolean(base?.first_trade_date && base.history.length && base.first_trade_date > chartStart(base.history.at(-1)!.date, "1y"));
  if (base && freshEnough && (yearCovered(base.history) || shortListing)) return base;
  try { return await refreshStockHistory(ticker, exchange, signal, onCached); }
  catch (error) {
    if (signal?.aborted || !base) throw error;
    return { ...base, warning: yearCovered(base.history) ? "최신 일봉 조회에 실패해 저장된 가격 이력을 표시합니다." : insufficient };
  }
}
