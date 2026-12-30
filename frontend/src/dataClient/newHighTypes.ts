import type { PeriodReturns } from "./periodReturnTypes";

export type HighType = "52_week" | "all_time";

export interface NewHighCounts {
  total: number;
  high_52_week: number;
  high_all_time: number;
}

export interface NewHighMarket {
  id: string;
  label: string;
  timezone: string;
  refresh_after?: string;
  default_exchange: string;
  exchanges: { id: string; label: string }[];
}

export interface NewHighReportIndex {
  market: string;
  date: string;
  counts: NewHighCounts;
  exchanges: Record<string, NewHighCounts>;
}

export interface NewHighClosure {
  market: string;
  date: string;
  label: string;
  reason?: string;
}

export interface NewHighIndex {
  recordedMarkets?: string[];
  schema_version: 1;
  markets: NewHighMarket[];
  reports: NewHighReportIndex[];
  closures: NewHighClosure[];
  refresh?: Record<string, NewHighRefresh>;
}

export interface NewHighRefresh {
  status: "updated" | "pending" | "error" | "closed" | "unsupported";
  target_date?: string;
  last_attempt_at?: string;
  last_success_at?: string;
  last_success_date?: string;
  next_retry_at?: string;
  message?: string;
}

export interface NewHighEntry {
  ticker: string;
  name: string;
  exchange: string;
  category: string;
  high_type: HighType;
  reason: string;
  description?: string;
  peers?: { ticker: string; name: string }[];
  change_pct?: number | null;
  period_returns?: PeriodReturns;
  session_open?: number | null;
  session_close?: number | null;
  session_cap?: {
    date: string;
    market_cap: number;
    market_cap_currency: string;
    source: "KRX" | "TradingView";
    fetched_at?: string;
  };
  currency?: string;
  market_cap?: number | null;
  market_cap_currency?: string | null;
  market_cap_usd?: number | null;
  market_cap_source?: string;
  market_cap_fetched_at?: string | null;
}

export interface NewHighReport {
  schema_version: 1;
  market: string;
  date: string;
  summary?: string;
  category_reasons?: Record<string, string>;
  sources?: { label: string; url?: string }[];
  entries: NewHighEntry[];
}
