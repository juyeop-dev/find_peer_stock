import { finalStockSession } from "../../../shared/verified-stock-history.mjs";
import { jsonSource, numeric, tvSymbol } from "./providers.js";

const regional = new Map([
  ["KRX", "korea"], ["TSE", "japan"], ["TWSE", "taiwan"], ["TPEX", "taiwan"],
  ["SSE", "china"], ["SZSE", "china"], ["XETR", "germany"], ["EURONEXT", "france"],
  ["LSE", "uk"], ["SIX", "switzerland"],
]);

function symbolFor({ticker, exchange}) {
  // US share class suffixes can also be country suffixes (e.g. .T).
  if (["NASDAQ", "NYSE", "AMEX"].includes(exchange) && !ticker.includes(":")) {
    return exchange + ":" + ticker.replaceAll("-", ".");
  }
  return tvSymbol(ticker, exchange);
}

async function scanCaps(scanner, tickers, fetcher) {
  const rows = await jsonSource(`https://scanner.tradingview.com/${scanner}/scan`, {
    symbols: { tickers }, columns: ["market_cap_basic", "fundamental_currency_code"],
    range: [0, tickers.length],
  }, fetcher);
  if (!Array.isArray(rows.data)) throw new Error("시총 응답 오류");
  const values = new Map();
  for (const row of rows.data) {
    const amount = numeric(row.d?.[0]), currency = row.d?.[1];
    if (amount > 0 && /^[A-Z]{3}$/.test(currency)) {
      values.set(row.s, { market_cap: amount, market_cap_currency: currency });
    }
  }
  return values;
}

async function readCaps(scanner, tickers, fetcher) {
  try {
    return await scanCaps(scanner, tickers, fetcher);
  } catch {
    // Retry only the affected scanner. Other exchanges may already have returned.
    return scanCaps(scanner, tickers, fetcher).catch(() => null);
  }
}

export async function marketCaps(stocks, fetcher = fetch) {
  const listings = stocks.filter(stock => !finalStockSession(stock.ticker))
    .map(stock => ({...stock, symbol: symbolFor(stock)}));
  const symbols = [...new Set(listings.map(row => row.symbol))];
  const groups = new Map();
  for (const symbol of symbols) {
    const scanner = regional.get(symbol.split(":")[0]);
    if (!scanner) continue;
    if (!groups.has(scanner)) groups.set(scanner, []);
    groups.get(scanner).push(symbol);
  }
  // Global amounts give a common USD sorting key. Display regional amounts
  // using the cap's currency, which can differ from the share price currency.
  if (symbols.length) groups.set("global", symbols);
  const scans = new Map(await Promise.all(Array.from(groups, async ([scanner, names]) =>
    [scanner, await readCaps(scanner, names, fetcher)])));
  const global = scans.get("global");
  const items = [], failed = [];
  for (const {ticker, exchange, symbol} of listings) {
    const usd = global?.get(symbol);
    const local = scans.get(regional.get(symbol.split(":")[0]));
    const cap = local?.get(symbol) ?? usd;
    if (!cap) {
      if (global === null || local === null) failed.push({ticker, exchange});
      continue;
    }
    items.push({ticker, exchange, ...cap,
      market_cap_usd: usd?.market_cap_currency === "USD" ? usd.market_cap : null});
  }
  if (failed.length && failed.length === listings.length) throw new Error("시총 제공처 조회 실패");
  return { fetched_at: new Date().toISOString(), items, failed };
}
