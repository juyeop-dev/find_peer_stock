import { requestOriginal } from "./liveStockDataClient";
import type { NewHighEntry } from "./newHighTypes";

type Listing = Pick<NewHighEntry, "ticker" | "exchange">;
type Value = {market_cap: number; market_cap_currency: string; market_cap_usd?: number | null};
type CapResponse = {fetched_at: string; items: (Listing & Value)[]; failed?: Listing[]};
export type CapStatus = "current" | "pending" | "missing" | "failed" | "previous";
export type CapResult = Partial<Value> & {status: CapStatus; fetchedAt?: string};
export const listingKey = (entry: Listing) => entry.exchange + ":" + entry.ticker;
const cache = new Map<string, {value: CapResult; checked: number}>();
const ttl = 60_000;
const size = 150;

export async function loadMarketCaps(entries: Listing[], signal: AbortSignal, force = false) {
  const results = new Map<string, CapResult>();
  const tasks: Listing[] = [];
  for (const [key, stock] of new Map(entries.map(row => [listingKey(row), row]))) {
    const cached = cache.get(key);
    if (!force && cached && Date.now() - cached.checked < ttl) results.set(key, cached.value);
    else tasks.push({ticker: stock.ticker, exchange: stock.exchange});
  }
  let cursor = 0;
  async function load() {
    while (cursor < tasks.length && !signal.aborted) {
      const stocks = tasks.slice(cursor, cursor + size);
      cursor += size;
      const requested = new Set(stocks.map(listingKey));
      for (let attempt = 0; attempt < 2 && requested.size; attempt++) {
        try {
          const response = await requestOriginal<CapResponse>({
            kind: "market-caps", stocks: stocks.filter(row => requested.has(listingKey(row))),
          }, signal);
          if (signal.aborted) return;
          const failed = new Set(response.failed?.map(listingKey));
          for (const row of response.items) {
            const key = listingKey(row);
            if (!requested.has(key) || !Number.isFinite(row.market_cap) || row.market_cap <= 0 ||
                !/^[A-Z]{3}$/.test(row.market_cap_currency)) continue;
            results.set(key, {status: "current", fetchedAt: response.fetched_at,
              market_cap: row.market_cap, market_cap_currency: row.market_cap_currency,
              market_cap_usd: row.market_cap_usd});
          }
          for (const key of requested) {
            if (failed.has(key)) continue;
            const value = results.get(key) ?? {status: "missing" as const};
            results.set(key, value);
            cache.set(key, {value, checked: Date.now()});
            requested.delete(key);
          }
        } catch {
          if (signal.aborted) return;
        }
      }
      for (const key of requested) {
        const previous = cache.get(key)?.value;
        results.set(key, previous?.market_cap ? {...previous, status: "previous"} : {status: "failed"});
      }
    }
  }
  await Promise.all([load(), load()]);
  return results;
}

export function capFor(entry: NewHighEntry, results?: Map<string, CapResult>): CapResult {
  const cap = results?.get(listingKey(entry));
  const savedAt = Date.parse(entry.market_cap_fetched_at ?? "");
  if (entry.market_cap && entry.market_cap > 0 && entry.market_cap_currency &&
      (!cap?.market_cap || savedAt > Date.parse(cap.fetchedAt ?? ""))) {
    const age = Date.now() - savedAt;
    return {status: age >= 0 && age < ttl ? "current" : "previous", market_cap: entry.market_cap, market_cap_currency: entry.market_cap_currency,
      market_cap_usd: entry.market_cap_usd, fetchedAt: entry.market_cap_fetched_at ?? undefined};
  }
  return cap ?? {status: "pending"};
}
