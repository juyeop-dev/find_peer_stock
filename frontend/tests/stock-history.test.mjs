import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { gzipSync } from "node:zlib";
import {priceArchiveUrl} from './compiled-price-archive.mjs';
import {compactPriceArchive} from '../build/compact-public-data.mjs';

let source = await readFile(new URL("../src/dataClient/stockHistoryClient.ts", import.meta.url), "utf8");
source = source.replace('from "./priceArchive"', `from "${priceArchiveUrl}"`);
source = source.replace('from "../../../shared/verified-stock-history.mjs"', `from "${new URL("../../shared/verified-stock-history.mjs", import.meta.url)}"`);
source = source.replace('import { liveDetailFor, requestOriginal } from "./liveStockDataClient";', 'const liveDetailFor = () => undefined; const requestOriginal = (...args) => { if (globalThis.stockHistoryTestSource) return globalThis.stockHistoryTestSource(...args); throw new Error("unit test should not request live data"); };');
const javascript = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { availableChartPeriods, chartPeriodLabel, chartStart, historyRange, yearCovered, getStockHistory, retainHistoricalPrices } = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`);
const point = date => ({ date, close: 100, adjusted_close: 100, volume: null });

test("year buttons follow the latest daily price and reach the first session", () => {
  const history = ["2000-01-04", "2000-12-22", "2023-12-22", "2026-12-22"].map(point);
  const periods = availableChartPeriods(history);
  assert.deepEqual(periods.map(period => chartPeriodLabel(period, history)), [
    "7일", "30일", "90일", "180일", "1년 전", "3년 전", "5년 전", "10년 전", "15년 전", "20년 전", "25년 전", "26년 전",
  ]);
  assert.deepEqual(historyRange(history, "3y"), history.slice(2));
  assert.deepEqual(historyRange(history, periods.at(-1)), history);
  assert.equal(chartStart("2024-02-29", "5y"), "2019-02-28");
  assert.equal(chartStart("2026-12-22", "10y"), "2016-12-22");
});

test("append only the remaining years without duplicating the final interval", () => {
  const years = (first, last) => {
    const history = [point(first), point(last)];
    return availableChartPeriods(history).slice(4).map(period => chartPeriodLabel(period, history));
  };
  assert.deepEqual(availableChartPeriods([]), [7, 30, 90, 180]);
  assert.deepEqual(years("1998-01-03", "2026-11-13"), ["1년 전", "3년 전", "5년 전", "10년 전", "15년 전", "20년 전", "25년 전", "28년 전"]);
  assert.deepEqual(years("1998-01-03", "2028-01-04").slice(-2), ["25년 전", "30년 전"]);
  assert.deepEqual(years("2014-04-01", "2024-01-09"), ["1년 전", "3년 전", "5년 전", "10년 전"]);
  assert.deepEqual(years("2024-12-18", "2026-11-01"), ["1년 전", "2년 전"]);
  assert.deepEqual(years("2025-02-13", "2026-11-01"), ["1년 전"]);
  assert.deepEqual(years("2026-02-13", "2026-11-01"), ["전체"]);
});

test("all early chart ranges start in January", () => {
  for (const year of [1998, 1999, 2000, 2001, 2002, 2003, 2004, 2005, 2006]) {
    assert.equal(chartStart("2026-12-15", `since${year}`), `${year}-01-01`);
  }
});
test("the 2007 range starts at the beginning of the year", () => {
  assert.equal(chartStart("2026-12-15", "since2007"), "2007-01-01");
});

test("the 2008 range starts at the beginning of the year", () => {
  assert.equal(chartStart("2026-12-15", "since2008"), "2008-01-01");
});

test("the 2009 range starts at the beginning of the year", () => {
  assert.equal(chartStart("2026-12-15", "since2009"), "2009-01-01");
});

test("stored histories cut off after the verified final session and keep the older curve", async t => {
  const archived = { ticker: "005030.KS", currency: "KRW", source: "Previous archive",
    prices: [["2010-01-04", 150, 120], ["2026-10-08", 18, 18], ["2026-10-29", 18, 18]] };
  const compiled = javascript.replaceAll("import.meta.env.BASE_URL", JSON.stringify("https://example.test/"));
  const client = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);
  t.mock.method(globalThis, "fetch", async () => new Response(gzipSync(JSON.stringify(archived))));
  const result = await client.getStockHistory(archived.ticker);
  assert.deepEqual(result.history.map(({date,close}) => [date,close]), [["2010-01-04",150],["2026-10-07",25],["2026-10-08",18]]);
  assert.equal(result.last_trading_date, "2026-10-08");
  assert.equal(result.history[0].adjusted_close, 120);
});
test("a shorter refresh keeps verified historical prices and never splices incompatible adjustments or currencies", () => {
  const old = {ticker:"TEST",currency:"USD",source:"Stored original",history:["2020-01-02","2021-01-04","2021-01-05","2021-01-06"].map(point)};
  old.history[0].adjusted_close = 80;
  const fresh = {...old,source:"Current original",history:["2021-01-04","2021-01-05","2021-01-06","2026-10-29"].map(point)};
  const merged = retainHistoricalPrices(old,fresh);
  assert.equal(merged.history[0].date,"2020-01-02");
  assert.equal(merged.history.at(-1).date,"2026-10-29");
  const revised = retainHistoricalPrices(old,{...fresh,history:fresh.history.map(row=>({...row,adjusted_close:90}))});
  assert.equal(revised.history.at(-1).date,"2026-10-29");
  assert.deepEqual(revised.unmerged_archive.history,old.history);
  assert.ok(revised.warning);
  assert.equal(retainHistoricalPrices(old,{...fresh,currency:"EUR"}).history[0].date,"2021-01-04");
});

test("verified close-only archives accept the latest daily quotes without blending dividend adjustments", () => {
  const previous = {ticker:"049720.KQ",currency:"KRW",source:"Yahoo Finance daily chart (spark)",first_trade_date:"2002-02-01",
    history:["2010-01-04","2026-06-24","2026-06-25","2026-06-26","2026-11-02"].map(point)};
  const fresh = {ticker:previous.ticker,currency:previous.currency,source:"Yahoo Finance daily chart",
    history:[...previous.history.slice(1).map(row=>({...row,adjusted_close:row.date<"2026-11-02"?95:100})),
      {date:"2026-12-09",close:110,adjusted_close:109,volume:6}]};
  const merged = retainHistoricalPrices(previous,fresh);
  assert.equal(merged.return_basis,"close");
  assert.equal(merged.first_trade_date,"2002-02-01");
  assert.deepEqual(merged.history.map(row=>row.date),[...previous.history.map(row=>row.date),"2026-12-09"]);
  assert.ok(merged.history.every(row=>row.close===row.adjusted_close));
  assert.equal(merged.history.at(-1).volume,6);
  assert.equal(merged.warning,undefined);

  const revision = {...fresh,history:fresh.history.map(row=>row.date==="2026-06-25"?{...row,close:130}:row)};
  assert.deepEqual(retainHistoricalPrices(previous,revision).unmerged_archive.history,previous.history);
  assert.ok(retainHistoricalPrices(previous,revision).warning);
  const littleOverlap = {...fresh,history:fresh.history.slice(-3)};
  assert.deepEqual(retainHistoricalPrices(previous,littleOverlap).unmerged_archive.history,previous.history);
});

test("an intraday terminal price is replaced by the final close without losing the older curve", () => {
  const source = "Yahoo Finance daily chart";
  const dates = ["2026-11-10", "2026-11-11", "2026-11-12"];
  const previous = { ticker: "005930.KS", currency: "KRW", source,
    history: [point("2010-01-04"), ...dates.map(point), { ...point("2026-11-13"), close: 206250, adjusted_close: 206250 }] };
  const fresh = { ticker: previous.ticker, currency: previous.currency, source,
    history: [...dates.map(point), { ...point("2026-11-13"), close: 206000, adjusted_close: 206000 },
      { ...point("2026-12-11"), close: 175900, adjusted_close: 175900 }] };
  const merged = retainHistoricalPrices(previous, fresh);
  assert.equal(merged.history[0].date, "2010-01-04");
  assert.equal(merged.history.at(-2).close, 206000);
  assert.equal(merged.history.at(-1).close, 175900);
  assert.equal(merged.unmerged_archive, undefined);

  const duringSession = retainHistoricalPrices(previous, {
    ...fresh, history: dates.map(point), unfinished_session: "2026-11-13",
  });
  assert.equal(duringSession.history.at(-1).date, "2026-11-12");
  assert.ok(duringSession.history.some(row => row.date === "2010-01-04"));
});

test("one year follows calendar dates including leap days instead of using 360 days", () => {
  assert.equal(chartStart("2026-10-30", "since2019"), "2019-01-01");
  assert.equal(chartStart("2026-10-30", "since2020"), "2020-01-01");
  assert.equal(chartStart("2026-10-29", "since2021"), "2021-01-01");
  assert.equal(chartStart("2026-10-29", "since2022"), "2022-01-01");
  assert.equal(chartStart("2026-10-27", "since2023"), "2023-01-01");
  assert.equal(chartStart("2026-10-26", "since2024"), "2024-01-01");
  assert.equal(chartStart("2026-10-20", "since2024H2"), "2024-07-01");
  assert.equal(chartStart("2026-10-20", "since2025"), "2025-01-01");
  assert.equal(chartStart("2026-10-19", "1y"), "2025-10-19");
  assert.equal(chartStart("2024-02-29", "1y"), "2023-02-28");
  assert.equal(chartStart("2025-02-28", "1y"), "2024-02-28");
  assert.equal(chartStart("2026-10-19", "2y"), "2024-10-19");
});

test("refresh cannot discard a recovered 2019 session even when both curves start on the same day", () => {
  const old={ticker:"RECOVERED",currency:"TWD",source:"Observed original",history:["2019-09-06","2019-09-09","2019-09-10","2019-09-11"].map(point)};
  old.history[1].adjusted_close = 95;
  const fresh={...old,source:"Yahoo original",history:["2019-09-06","2019-09-10","2019-09-11","2026-10-30"].map(point)};
  const merged=retainHistoricalPrices(old,fresh);
  assert.deepEqual(merged.history.map(row=>row.date),["2019-09-06","2019-09-09","2019-09-10","2019-09-11","2026-10-30"]);
  assert.deepEqual(merged.history[1],old.history[1]);
  const revised=retainHistoricalPrices(old,{...fresh,history:fresh.history.map(row=>({...row,adjusted_close:90}))});
  assert.deepEqual(revised.unmerged_archive.history,old.history);
  assert.equal(revised.history.at(-1).date,"2026-10-30");
  assert.ok(revised.warning);
});
test("a non-trading anniversary includes its previous close, and a recent IPO keeps its actual data", () => {
  const full = ["2025-10-01", "2025-10-17", "2025-10-20", "2026-10-19"].map(point);
  assert.equal(historyRange(full, "1y")[0].date, "2025-10-17");
  assert.ok(yearCovered(full));
  const recent = ["2026-06-01", "2026-10-19"].map(point);
  assert.deepEqual(historyRange(recent, "1y"), recent);
  assert.equal(yearCovered(recent), false);
  assert.deepEqual(historyRange([], "1y"), []);
});

test("a fresh inline snapshot cannot hide the losslessly compressed 2023 archive", async () => {
  const originalFetch = globalThis.fetch;
  const today = new Date().toISOString().slice(0, 10);
  // Resolve Vite's base path before transpiling this network path.
  const patched = javascript.replaceAll("import.meta.env.BASE_URL", '"/"');
  const client = await import(`data:text/javascript;base64,${Buffer.from(patched).toString("base64")}`);
  globalThis.fetch = async () => new Response(gzipSync(JSON.stringify({ticker:"TEST",currency:"USD",source:"verified",fetched_at:new Date().toISOString(),prices:[["2022-12-30",10,10],[today,20,20]]})));
  try {
    const result = await client.getStockHistory("TEST", undefined, undefined, false, {ticker:"TEST",currency:"USD",source:"short inline",fetched_at:new Date().toISOString(),history:[point("2024-06-28"),point(today)]});
    assert.equal(result.history[0].date,"2022-12-30");
    assert.equal(result.source,"verified");
  } finally { globalThis.fetch = originalFetch; }
});

test("an open chart checks for a new session even when the published prices were just fetched", async () => {
  const originalFetch = globalThis.fetch;
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const ticker = "AUTOMATIC";
  const published = {ticker,currency:"KRW",source:"Saved",fetched_at:new Date().toISOString(),
    prices:[["2024-01-03",100,100],[yesterday,100,100]]};
  const fresh = {ticker,currency:"KRW",source:"Live",fetched_at:published.fetched_at,
    history:[point("2024-01-03"),point(yesterday),{...point(today),close:110,adjusted_close:110}]};
  const client = await import(`data:text/javascript;base64,${Buffer.from(javascript.replaceAll("import.meta.env.BASE_URL", '"/"')).toString("base64")}`);
  let checks = 0;
  globalThis.fetch = async () => new Response(gzipSync(JSON.stringify(published)));
  globalThis.stockHistoryTestSource = async () => { checks++; return {items:[fresh]}; };
  try {
    const result = await client.getStockHistory(ticker);
    assert.equal(result.history.at(-1).date,today);
    assert.equal(result.history.at(-1).close,110);
    await client.getStockHistory(ticker);
    assert.equal(checks,1,"the successful source check can be reused during the polling interval");
  } finally {
    globalThis.fetch = originalFetch;
    delete globalThis.stockHistoryTestSource;
  }
});

test("2017 and 2018 ranges include the prior close and retain later year controls", () => {
  assert.equal(chartStart("2026-11-11", "since2017"), "2017-01-01");
  const older=["2016-12-30", "2017-01-02", "2018-01-02", "2026-11-10"].map(point);
  assert.deepEqual(historyRange(older,"since2017"), older);
  assert.equal(chartStart("2026-11-02", "since2018"), "2018-01-01");
  assert.equal(chartStart("2026-11-02", "since2019"), "2019-01-01");
  const rows=["2017-12-29", "2018-01-02", "2019-01-02", "2026-10-30"].map(point);
  assert.deepEqual(historyRange(rows,"since2018"), rows);
});


test("2016 range includes the preceding close for a fixed calendar start", () => {
  assert.equal(chartStart("2026-11-12", "since2016"), "2016-01-01");
  const points = [{date:"2015-12-30",close:10},{date:"2016-01-04",close:11},{date:"2017-01-02",close:12}];
  assert.deepEqual(historyRange(points,"since2016"), points);
});


test("2015 range preserves the previous close for a fixed calendar start", () => {
  assert.equal(chartStart("2026-11-13","since2015"),"2015-01-01");
  const prices=[{date:"2014-12-29",close:1},{date:"2014-12-30",close:2},{date:"2015-01-02",close:3}];
  assert.deepEqual(historyRange(prices,"since2015"),prices.slice(1));
});


test("a 2015 IPO's fresh short snapshot cannot hide its first trading year",async()=>{
  const oldFetch=globalThis.fetch,today=new Date().toISOString().slice(0,10),calls=[];
  const client=await import(`data:text/javascript;base64,${Buffer.from(javascript.replaceAll("import.meta.env.BASE_URL",'"/"')+'\n// 2015 IPO archive').toString("base64")}`);
  globalThis.fetch=async url=>{calls.push(url);return new Response(gzipSync(JSON.stringify({ticker:"IPO2015",currency:"USD",source:"verified listing archive",first_trade_date:"2015-06-01",fetched_at:new Date().toISOString(),prices:[["2015-06-01",10,10],[today,20,20]]})));};
  try {
    const result=await client.getStockHistory("IPO2015",undefined,undefined,false,{ticker:"IPO2015",currency:"USD",source:"short snapshot",first_trade_date:"2015-06-01",fetched_at:new Date().toISOString(),history:[point("2025-01-02"),point(today)]});
    assert.equal(result.history[0].date,"2015-06-01");assert.equal(calls.length,1);
  } finally {globalThis.fetch=oldFetch;}
});

test('2014 archive controls preserve prior closes and read lossless prices through the real fetch client',async()=>{
  assert.equal(chartStart('2026-11-14','since2014'),'2014-01-01');
  assert.equal(chartStart('2026-11-14','since2013'),'2013-01-01');
  const points=['2013-12-27','2013-12-30','2014-01-02','2014-12-27','2014-12-29'].map(point);
  assert.deepEqual(historyRange(points,'since2014'),points.slice(1));
  const oldFetch=globalThis.fetch;
  const client=await import(`data:text/javascript;base64,${Buffer.from(javascript.replaceAll('import.meta.env.BASE_URL','"/"')+'\n// delta archive integration').toString('base64')}`);
  const archive={ticker:'DELTA2014',currency:'TWD',source:'verified original',fetched_at:new Date().toISOString(),prices:[['2013-12-30',10,5],['2014-01-02',11,5.5],['2014-12-27',12,6],['2014-12-29',13,6.5]]};
  globalThis.fetch=async()=>new Response(gzipSync(JSON.stringify(compactPriceArchive(archive))));
  try {
    const result=await client.getStockHistory('DELTA2014',undefined,undefined,false);
    assert.deepEqual(result.history.map(row=>[row.date,row.close,row.adjusted_close]),archive.prices);
  } finally {globalThis.fetch=oldFetch;}
});
