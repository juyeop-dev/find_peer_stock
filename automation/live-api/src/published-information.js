import { information } from "./information.js";

const archiveBase = "https://juyeop-dev.github.io/find_peer_stock/data/stock-information/";

async function archive(ticker, fetcher) {
  const filename = encodeURIComponent(ticker).replaceAll("%", "~");
  const response = await fetcher(archiveBase + filename + ".json.gz", {signal: AbortSignal.timeout(10000)});
  if (!response.ok) throw new Error("Missing financial archive");
  const bytes = new Uint8Array(await response.arrayBuffer());
  const source = bytes[0] === 31 && bytes[1] === 139
    ? new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")))
    : new Response(bytes);
  const stored = await source.json();
  if (stored.ticker !== ticker || !Array.isArray(stored.financials)) throw new Error("Invalid financial archive");
  return stored;
}

export function includeArchive(live, stored) {
  const key = row => row.type + ":" + row.period_end + ":" + row.currency;
  const periods = new Map(stored.financials.map(row => [key(row), row]));
  for (const row of live.financials) {
    const prior = periods.get(key(row));
    if (prior && prior.currency === row.currency && (prior.eps != null || prior.bps != null || prior.per != null)) {
      periods.set(key(row), {...row, eps: row.eps ?? prior.eps, bps: row.bps ?? prior.bps, per: row.per ?? prior.per,
        indicator_source: prior.indicator_source ?? prior.source, indicator_url: prior.indicator_url ?? prior.source_url});
    } else {
      periods.set(key(row), row);
    }
  }
  const financials = [...periods.values()].sort((a,b) => a.period_end.localeCompare(b.period_end) || a.type.localeCompare(b.type));
  const result = {...live, requested_start: "1998-01-01", financials,
    financial_coverage: {...live.financial_coverage, first_period: financials[0]?.period_end ?? null,
      latest_period: financials.at(-1)?.period_end ?? null}};
  for (const field of new Set([...Object.keys(stored), ...Object.keys(live)])) {
    if (!/^historical_\d{4}(_h2)?_coverage$/.test(field)) continue;
    const coverage = live[field] ?? stored[field];
    if (!coverage) continue;
    const rows = financials.filter(r => r.period_end >= coverage.start && r.period_end <= coverage.end);
    result[field] = {...coverage, periods: rows.length, annual_periods: rows.filter(r => r.type === "annual").length,
      quarterly_periods: rows.filter(r => r.type === "quarterly").length};
  }
  return result;
}

export async function publishedInformation(stock, fetcher = fetch) {
  const [stored, live] = await Promise.allSettled([archive(stock.ticker, fetcher), information(stock, fetcher)]);
  if (live.status === "fulfilled") {
    if (stored.status === "fulfilled") return includeArchive(live.value, stored.value);
    live.value.warnings.push("저장된 과거 실적을 불러오지 못했습니다.");
    return live.value;
  }
  if (stored.status === "rejected") throw live.reason;
  const result = stored.value;
  return {...result, warnings: [...result.warnings, "최신 정보 조회에 실패해 저장된 자료를 표시합니다."]};
}
