// Each entry identifies the traded listing and the checked regular-session observations.
const verified = new Map([
  ["005030.KS", {
    currency: "KRW", finalSession: "2026-10-08", source: "KRX 정규장",
    closes: [["2026-10-07", 25, 11689418], ["2026-10-08", 18, 18549950]],
    reference: "https://kind.krx.co.kr/external/2026/09/21/000549/20260921001443/68051.htm",
  }],
  ["006380.KS", {
    currency: "KRW", finalSession: "2026-09-16", source: "KRX 정규장",
    closes: [["2026-09-15", 44, 2450637], ["2026-09-16", 43, 2653857]],
    reference: "https://raw.githubusercontent.com/FinanceData/fdr_krx_data_cache/master/data/listing/krx/2026-09-16.csv",
  }],
  ["084180.KQ", {
    currency: "KRW", finalSession: "2026-09-30", source: "KRX 정규장",
    closes: [["2026-09-29", 219, 2429289], ["2026-09-30", 210, 3125411]],
    reference: "https://raw.githubusercontent.com/FinanceData/fdr_krx_data_cache/master/data/listing/krx/2026-09-30.csv",
  }],
  ["9508.T", {
    currency: "JPY", finalSession: "2026-09-28", source: "JPX 정규장",
    closes: [["2026-09-25", 2061.5, 1986100], ["2026-09-28", 2098, 2515200]],
    reference: "https://www.jpx.co.jp/automation/markets/statistics-equities/daily/files/202609/stq_20260928.pdf",
  }],
  ["FSEA", {
    currency: "USD", finalSession: "2026-09-30", source: "Nasdaq 정규장",
    closes: [["2026-09-29", 17.25, 19825], ["2026-09-30", 17.25, 9397]],
    reference: "https://stockanalysis.com/stocks/fsea/history/",
  }],
  ["NSTS", {
    currency: "USD", finalSession: "2026-09-30", source: "Nasdaq 정규장",
    closes: [["2026-09-29", 14.185, 23166], ["2026-09-30", 14.26, 102744]],
    reference: "https://chartexchange.com/symbol/nasdaq-nsts/historical/",
  }],
  ["EURONEXT:KMR", {
    currency: "EUR", previousSession: "2026-12-10", source: "S&P Global Market Intelligence 일봉",
    closes: [["2026-12-11", 3.68, 40000]],
    reference: "https://stockanalysis.com/quote/ise/KMR/history/",
  }],
]);

export const tradingViewQuoteCurrencies = new Map([["LSE:KAKU", "GBX"]]);

export function finalStockSession(ticker) {
  return verified.get(ticker.toUpperCase())?.finalSession;
}

export function verifiedStockHistory(ticker) {
  const rule = verified.get(ticker.toUpperCase());
  if (!rule?.finalSession) return undefined;
  return applyVerifiedStockHistory({ ticker, currency: rule.currency, source: rule.source, history: [] });
}

export function applyVerifiedStockHistory(value) {
  const rule = verified.get(value.ticker.toUpperCase());
  if (!rule || rule.currency !== value.currency) return value;
  if (rule.previousSession && !value.history.some(point => point.date === rule.previousSession)) return value;
  const points = rule.finalSession ? value.history.filter(point => point.date <= rule.finalSession) : value.history;
  const byDate = new Map(points.map(point => [point.date, point]));
  for (const [date, close, volume] of rule.closes) {
    const existing = byDate.get(date);
    const adjusted_close = existing && Math.abs(existing.close - close) < 0.0001 ? existing.adjusted_close : close;
    byDate.set(date, { date, close, adjusted_close, volume });
  }
  return {
    ...value,
    source: value.source.includes(rule.source) ? value.source : `${value.source} · ${rule.source} 확인`,
    verified_close_source: rule.reference,
    history: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
    ...(rule.finalSession ? { last_trading_date: rule.finalSession } : {}),
  };
}
