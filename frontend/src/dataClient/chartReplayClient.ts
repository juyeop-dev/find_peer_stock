import { applyVerifiedStockHistory, finalStockSession, verifiedStockHistory } from "../../../shared/verified-stock-history.mjs";
import { getConfirmedRecentCloses, getOriginalStockHistory, getPublishedStockHistory, retainHistoricalPrices } from "./stockHistoryClient";
import type { StockHistory } from "./stockHistoryClient";
import { validateReplayMarket } from "./chartReplay";
import type { ReplayMarket } from "./chartReplay";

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
    return data.markets.map(validateReplayMarket) as ReplayMarket[];
  })().catch(error => { snapshot = undefined; throw error; });
  return snapshot;
}
export function isReplayStock(ticker: string) {
  return Boolean(ticker) && ticker !== "^KS11" && ticker !== "GC=F";
}

// Keep replay independent of the quote/detail cache, which may contain a live bar.
const stocks = new Map<string, { checked: number; stock: StockHistory; published?: StockHistory }>();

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
  if (cached && checked - cached.checked < REPLAY_REFRESH_MS) return cached.stock;
  const timeout = AbortSignal.timeout(12_000);
  const request = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const read = (task: Promise<StockHistory | undefined>) => task.then(value => closedHistory(value, ticker)).catch(() => undefined);
  const terminal = finalStockSession(ticker);
  const [published, original, closes] = await Promise.all([
    cached?.published ?? read(getPublishedStockHistory(ticker, request)),
    terminal ? undefined : read(getOriginalStockHistory(ticker, exchange, request)),
    terminal ? undefined : read(getConfirmedRecentCloses(ticker, request)),
  ]);
  signal?.throwIfAborted();
  let stock: StockHistory | undefined = published ?? verifiedStockHistory(ticker);
  if (original && (!stock || original.currency === stock.currency)) {
    stock = retainHistoricalPrices(stock, original);
  }
  const previous = stocks.get(key)?.stock;
  if (previous && (!stock || previous.history.at(-1)!.date > stock.history.at(-1)!.date)
      && (!original?.unfinished_session || previous.history.at(-1)!.date < original.unfinished_session)) {
    stock = previous;
  }
  // A rolling three-month snapshot must never replace a longer, incompatible curve.
  if (closes && (!stock || (closes.currency === stock.currency &&
      closes.history.at(-1)!.date > stock.history.at(-1)!.date))) {
    const merged = retainHistoricalPrices(stock, closes);
    if (!merged.unmerged_archive) stock = merged;
  }
  if (!stock) throw new Error("종목 일봉을 확인할 수 없습니다. 다시 조회해 주세요.");
  if (stocks.size >= 8 && !stocks.has(key)) stocks.delete(stocks.keys().next().value!);
  stocks.set(key, { checked, stock, published });
  return stock;
}

export async function getReplayMarket(ticker: string, name: string, exchange?: string, signal?: AbortSignal, start?: string): Promise<ReplayMarket> {
  signal?.throwIfAborted();
  if (!isReplayStock(ticker)) {
    const market = (await getReplayMarkets()).find(row => row.ticker === ticker);
    if (!market) throw new Error(`${name}의 저장 차트가 없습니다.`);
    return market;
  }
  const latest = await loadReplayStock(ticker.toUpperCase(), exchange, signal);
  // Keep older ranges accessible when the provider changed adjustment basis.
  const archive = latest.unmerged_archive;
  const stock = archive && start && start < latest.history[0].date && archive.history[0].date < latest.history[0].date
    ? archive : latest;
  return validateReplayMarket({ ticker, name, currency: stock.currency, source: stock.source, bars: stock.history });
}
