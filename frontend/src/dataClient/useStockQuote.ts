import { useCallback } from "react";
import { liveQuoteFor, refreshQuotes } from "./liveStockDataClient";
import { usePollingData } from "./usePollingData";

export function useStockQuote(ticker: string, exchange?: string) {
  const load = useCallback((signal: AbortSignal) => refreshQuotes([{ ticker, exchange }], signal), [ticker, exchange]);
  const { refreshing, error } = usePollingData(ticker ? load : null);
  return { quote: ticker ? liveQuoteFor(ticker) : undefined, refreshing, error };
}
