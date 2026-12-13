interface HistoryPoint {
  date: string;
  close: number;
  adjusted_close: number;
  volume: number | null;
}

interface DailyHistory {
  ticker: string;
  currency: string;
  source: string;
  history: HistoryPoint[];
  last_trading_date?: string;
  verified_close_source?: string;
}

export const tradingViewQuoteCurrencies: ReadonlyMap<string, string>;
export function finalStockSession(ticker: string): string | undefined;
export function verifiedStockHistory(ticker: string): DailyHistory | undefined;
export function applyVerifiedStockHistory<T extends DailyHistory>(value: T): T;
