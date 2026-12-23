import { applyVerifiedStockHistory, finalStockSession, verifiedStockHistory } from "../../../shared/verified-stock-history.mjs";
import { getConfirmedRecentCloses, getOriginalStockHistory, getPublishedStockHistory, retainHistoricalPrices } from "./stockHistoryClient";
import type { StockHistory } from "./stockHistoryClient";
import { validateReplayMarket } from "./chartReplay";
import type { ReplayMarket } from "./chartReplay";

function replayBasis(bars: ReplayMarket["bars"]): "adjusted" | "close" {
  return bars.some(point => point.adjusted_close !== point.close) ? "adjusted" : "close";
}

export const REPLAY_REFRESH_MS = 5 * 60_000;
let snapshot: Promise<ReplayMarket[]> | undefined;
let expires = 0;
function getReplayMarkets() {
  if (snapshot && Date.now() < expires) return snapshot;
  expires = Date.now() + REPLAY_REFRESH_MS;
  snapshot = (async () => {
    const options = { cache: "no-cache", signal: AbortSignal.timeout(12_000) } as const;
    let response = await fetch(`${import.meta.env.BASE_URL}data/chart-replay/markets.json.gz`, options);
    if(response.status===404)response=await fetch(`${import.meta.env.BASE_URL}data/chart-replay/markets.json`, options);
    if (!response.ok) throw new Error("시장 차트 자료를 불러오지 못했습니다. 다시 시도해 주세요.");
    const bytes=await response.arrayBuffer(),magic=new Uint8Array(bytes,0,Math.min(2,bytes.byteLength));
    const text=magic[0]===0x1f&&magic[1]===0x8b?await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text():new TextDecoder().decode(bytes);
    const data = JSON.parse(text);
    if (data.schema_version !== 1 || !Array.isArray(data.markets)) throw new Error("시장 차트 자료의 형식이 올바르지 않습니다.");
    const checkedAt = Date.now();
    return data.markets.map((row: ReplayMarket) => ({
      ...validateReplayMarket(row), checkedAt, basis: replayBasis(row.bars),
      warning: data.refresh_failed?.includes(row.ticker) ? "원본 수집 실패로 이전 거래 자료를 표시합니다." : undefined,
    }));
  })().catch(error => { snapshot = undefined; throw error; });
  return snapshot;
}
export function isReplayStock(ticker: string) {
  return Boolean(ticker) && ticker !== "^KS11" && ticker !== "GC=F";
}

// Keep replay independent of the quote/detail cache, which may contain a live bar.
const stocks = new Map<string, { checked: number; stock: StockHistory; warning?: string; retry?: boolean }>();

export function invalidateReplayCheck(ticker: string, exchange?: string) {
  if (!isReplayStock(ticker)) expires = 0;
  const entry = stocks.get(JSON.stringify([ticker.toUpperCase(), exchange]));
  if (entry) entry.retry = true;
}

function closedHistory(value: StockHistory | undefined, ticker: string) {
  if (!value || value.ticker.toUpperCase() !== ticker) return;
  const stock = applyVerifiedStockHistory({ ...value, ticker,
    history: value.history.filter(point => !value.unfinished_session || point.date < value.unfinished_session) });
  validateReplayMarket({ ticker, name: ticker, currency: stock.currency, source: stock.source, bars: stock.history });
  return stock;
}

async function loadReplayStock(ticker: string, exchange?: string, signal?: AbortSignal) {
  const key = JSON.stringify([ticker, exchange]);
  const cached = stocks.get(key);
  const checked = Date.now();
  if (cached && !cached.retry && !cached.warning && checked - cached.checked < REPLAY_REFRESH_MS) return cached;
  const timeout = AbortSignal.timeout(12_000);
  const request = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const read = (task: Promise<StockHistory | undefined>) => task.then(value => closedHistory(value, ticker)).catch(() => undefined);
  const terminal = finalStockSession(ticker);
  const [published, original, closes] = await Promise.all([
    read(getPublishedStockHistory(ticker, request)),
    terminal ? undefined : read(getOriginalStockHistory(ticker, exchange, request)),
    terminal ? undefined : read(getConfirmedRecentCloses(ticker, request)),
  ]);
  signal?.throwIfAborted();
  const previous = stocks.get(key);
  let stock: StockHistory | undefined = published ?? previous?.stock ?? verifiedStockHistory(ticker);
  const usableOriginal = original && (!stock || original.currency === stock.currency);
  let verified = Boolean(published || usableOriginal || terminal);
  if (usableOriginal) {
    stock = retainHistoricalPrices(stock, original);
  }
  const canKeepPrevious = previous && (!original?.unfinished_session || previous.stock.history.at(-1)!.date < original.unfinished_session);
  if (canKeepPrevious && stock && replayBasis(previous.stock.history) === "adjusted" && replayBasis(stock.history) === "close") {
    stock = retainHistoricalPrices(previous.stock, { ...stock, return_basis: "close" });
    verified = false;
  }
  if (canKeepPrevious && (!stock || previous.stock.history.at(-1)!.date > stock.history.at(-1)!.date)) {
    stock = previous.stock;
    verified = false;
  }
  // A rolling three-month snapshot must never replace a longer, incompatible curve.
  if (closes && (!stock || (closes.currency === stock.currency &&
      closes.history.at(-1)!.date >= stock.history.at(-1)!.date))) {
    const merged = retainHistoricalPrices(stock, closes);
    if (!merged.unmerged_archive && !merged.warning) {
      if (!stock || closes.history.at(-1)!.date > stock.history.at(-1)!.date) stock = merged;
      verified = true;
    } else if (stock && closes.history.at(-1)!.date > stock.history.at(-1)!.date) {
      stock = { ...stock, warning: merged.warning ?? "최근 종가의 기준이 달라 기존 자료를 유지합니다." };
    }
  }
  if (!stock) throw new Error("종목 일봉을 확인할 수 없습니다. 다시 조회해 주세요.");
  if (stocks.size >= 8 && !stocks.has(key)) stocks.delete(stocks.keys().next().value!);
  const result = { checked: verified ? checked : previous?.checked ?? 0, stock,
    warning: stock.warning ?? (!verified ? "갱신 실패로 마지막 확인 자료를 표시합니다." : undefined) };
  stocks.set(key, result);
  return result;
}

export async function getReplayMarket(ticker: string, name: string, exchange?: string, signal?: AbortSignal, start?: string): Promise<ReplayMarket> {
  signal?.throwIfAborted();
  if (!isReplayStock(ticker)) {
    const market = (await getReplayMarkets()).find(row => row.ticker === ticker);
    if (!market) throw new Error(`${name}의 저장 차트가 없습니다.`);
    return market;
  }
  const { stock: latest, checked, warning } = await loadReplayStock(ticker.toUpperCase(), exchange, signal);
  // Keep older ranges accessible when the provider changed adjustment basis.
  const archive = latest.unmerged_archive;
  const stock = archive && start && start < latest.history[0].date && archive.history[0].date < latest.history[0].date
    ? archive : latest;
  return validateReplayMarket({ ticker, name, currency: stock.currency, source: stock.source, bars: stock.history,
    basis: replayBasis(stock.history),
    checkedAt: checked || undefined, warning });
}
