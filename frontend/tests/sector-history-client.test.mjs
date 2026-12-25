import assert from "node:assert/strict";
import { readFile, mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import test from "node:test";
import ts from "typescript";
import {compactSector, compactPublicData, compactJsonWhitespace} from "../build/compact-public-data.mjs";
import { gzipSync, gunzipSync } from "node:zlib";
import { packSectorDay } from "../../shared/sector-day.mjs";
import { publishSectorReturns } from "../../scripts/sector_archive.mjs";
import { priceArchiveUrl } from "./compiled-price-archive.mjs";
const moduleUrl = source => `data:text/javascript;base64,${Buffer.from(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText).toString("base64")}`;
const sectorReturnsUrl = new URL("../../shared/sector-returns.mjs", import.meta.url).href;
const resolveSectorReturns = text => text.replaceAll('"../../../shared/sector-returns.mjs"', `"${sectorReturnsUrl}"`);
const rankSource = await readFile(new URL("../src/dataClient/sectorRankings.ts", import.meta.url), "utf8");
const rankJs = ts.transpileModule(rankSource, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const rankUrl = `data:text/javascript;base64,${Buffer.from(rankJs).toString("base64")}`;
let source = await readFile(new URL("../src/dataClient/sectorDataClient.ts", import.meta.url), "utf8");
const names = JSON.parse(await readFile(new URL("../../data/seed/korean_company_names.json", import.meta.url), "utf8"));
source = source.replace('import koreanCompanyNames from "../../../data/seed/korean_company_names.json";', `const koreanCompanyNames = ${JSON.stringify(names)};`);
source = source.replace('from "./sectorRankings";', `from "${rankUrl}";`).replace('import { classifiedSectorStock } from "./sectorRankings";', `import { classifiedSectorStock } from "${rankUrl}";`);
const historySource = (await readFile(new URL("../src/dataClient/stockHistoryClient.ts", import.meta.url), "utf8"))
  .replace('from "./priceArchive"', `from "${priceArchiveUrl}"`)
  .replace('from "../../../shared/verified-stock-history.mjs"', `from "${new URL("../../shared/verified-stock-history.mjs", import.meta.url)}"`)
  .replace('import { liveDetailFor, requestOriginal } from "./liveStockDataClient";', 'const liveDetailFor = () => undefined; const requestOriginal = () => {throw new Error("No live history expected");};')
  .replaceAll("import.meta.env.BASE_URL", '"/"');
const explorer = resolveSectorReturns(await readFile(new URL("../src/dataClient/sectorExplorer.ts", import.meta.url), "utf8"))
  .replace('from "./stockHistoryClient"', `from "${moduleUrl(historySource)}"`);
const priceSource = resolveSectorReturns(await readFile(new URL("../src/dataClient/sectorPriceReturns.ts", import.meta.url), "utf8"))
  .replace('from "./sectorExplorer"', `from "${moduleUrl(explorer)}"`);
const priceJs = ts.transpileModule(priceSource, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const priceUrl = `data:text/javascript;base64,${Buffer.from(priceJs).toString("base64")}`;
const prices = await import(priceUrl);
source = source.replace('from "./sectorPriceReturns";', `from "${priceUrl}";`);
source = resolveSectorReturns(source);
source = source.replace('from "../../../shared/sector-week.mjs";', `from "${new URL("../../shared/sector-week.mjs", import.meta.url)}";`);
source = source.replace('from "../../../shared/sector-day.mjs";', `from "${new URL("../../shared/sector-day.mjs", import.meta.url)}";`);
source = source.replace('import { requestOriginal } from "./liveStockDataClient";', 'const requestOriginal = async () => { throw new Error("Historical records must not request live prices"); };').replaceAll("import.meta.env.BASE_URL", '"/"');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const client = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
const stock = (ticker, date, price) => ({ ticker, date, price, sector: "Electronic Technology", industry: "Semiconductors", currency: "KRW", exchange: "KOSPI", turnover: 100, market_cap: 1000, returns: { day: 1, week: 2, month: 3, quarter: 4, year: 5 } });
const snapshot = (date, ticker, price) => ({ schema_version: 1, market: "korea", currency: "KRW", date, fetched_at: date + "T06:30:00Z", stocks: [stock(ticker, date, price)] });
test("archived and latest sector records use verified names without changing prices", async () => {
  const original = globalThis.fetch;
  const current = snapshot("2026-10-20", "024110.KS", 20000), old = snapshot("2026-10-01", "011200.KS", 19000);
  current.stocks[0].name = "중소기업은행";
  old.stocks[0].name = "에이치엠엠";
  globalThis.fetch = async url => url.includes("weekly/") ? new Response(null, {status: 404}) : new Response(url.includes("daily/") ? gzipSync(JSON.stringify(old)) : JSON.stringify(current));
  try {
    assert.equal((await client.getSectorData()).stocks[0].name, "기업은행");
    const archived = await client.getSectorSnapshot("2026-10-01");
    assert.equal(archived.stocks[0].name, "HMM");
    assert.equal(archived.stocks[0].price, 19000);
  } finally { globalThis.fetch = original; }
});
test("history selection never replaces the latest cache, and detail membership and price use the selected day's snapshot", async () => {
  const original = globalThis.fetch;
  const current = snapshot("2026-10-21", "005930.KS", 140), old = snapshot("2026-10-19", "000001.KS", 100);
  const paths = [];
  globalThis.fetch = async url => {
    const path = new URL(url, "https://example.test").pathname; paths.push(path);
    if (path.includes("weekly/") || path.includes("stock-history/")) return new Response(null, {status: 404});
    return new Response(path.includes("daily/") ? gzipSync(JSON.stringify(old)) : JSON.stringify(current));
  };
  try {
    const historical = await client.getSectorSnapshot("2026-10-19", undefined, true);
    assert.equal(historical.archived, true); assert.equal(historical.stocks[0].price, 100); assert.equal(historical.source_fetched_at, undefined);
    assert.equal((await client.getSectorData()).stocks[0].price, 140);
    assert.equal((await client.getSectorStock("000001.KS", new AbortController().signal, "2026-10-19")).price, 100);
    await assert.rejects(() => client.getSectorSnapshot("2026-10-18"), /일치/);
    const before = paths.length;
    await assert.rejects(() => client.getSectorSnapshot("../../index"));
    await assert.rejects(() => client.getSectorSnapshot("2026-02-30"));
    assert.equal(paths.length, before);
  } finally { globalThis.fetch = original; }
});


test("columnar sector archives retain precision, nulls, absent properties and original row order",()=>{
  const original={schema_version:1,date:"2015-01-02",stocks:[{ticker:"A",price:1.1234567890123,zero:0,returns:{week:null,day:-7}},{ticker:"B",optional:null,price:0.5}]};
  const packed=compactSector(original);
  assert.deepEqual(client.expandSectorArchive(packed),original);
  for(const bad of [
    {...packed,encoding:"unknown"},
    {...packed,stock_fields:[["ticker","ticker"]]},
    {...packed,stock_fields:[["__proto__"]]},
    {...packed,stock_rows:[[99,1]]},
    {...packed,stock_rows:[[0]]},
    {...packed,stock_rows:[[0.5,1]]},
  ])assert.throws(()=>client.expandSectorArchive(bad));
});

test("latest sector reads gzip, host-decoded JSON and legacy fallback without dropping cached prices",async()=>{
  const original=globalThis.fetch;
  try {
    for(const [date,price,compressed] of [["2026-10-22",160,true],["2026-10-23",170,false]]) {
      const value=snapshot(date,"005930.KS",price);
      globalThis.fetch=async()=>new Response(compressed?gzipSync(JSON.stringify(value)):JSON.stringify(value));
      assert.equal((await client.getSectorData()).stocks[0].price,price);
    }
    const paths=[],legacy=snapshot("2026-10-24","005930.KS",180);
    globalThis.fetch=async url=>{
      const path=new URL(url,"https://example.test").pathname;paths.push(path);
      return path.endsWith('.gz')?new Response('',{status:404}):Response.json(legacy);
    };
    assert.equal((await client.getSectorData()).stocks[0].price,180);
    assert.deepEqual(paths,["/data/sectors/index.json.gz","/data/sectors/index.json","/data/sectors/returns.json.gz","/data/sectors/returns.json"]);
    globalThis.fetch=async()=>{throw new Error('Source unavailable');};
    assert.equal((await client.getSectorData()).stocks[0].price,180);
  } finally {globalThis.fetch=original;}
});

test("selecting a day reads its listing and opening one sector reads only its stock histories", async () => {
  const original = globalThis.fetch;
  const date = "2024-02-29";
  const historical = snapshot(date, "005930.KS", 999);
  historical.stocks.push(stock("000660.KS", date, 999), stock("000020.KS", date, 999));
  const key = "a".repeat(64);
  const dates = ["2023-02-28", "2023-11-29", "2024-01-29", "2024-02-22", "2024-02-28", date];
  const profiles = [];
  const save = packSectorDay(historical, profile => profiles.push(profile) - 1);
  const ticker = "005930.KS";
  const history = {ticker, currency: "KRW", source: "Daily trial", prices: dates.slice(0, -1).map(day => [day, 99, 99]), prior_snapshots: [
    {ticker, currency: "KRW", source: "Independent daily trial", complete_history: true,
      prices: dates.map((day, i) => [day, 100 + 10 * i, 100 + 10 * i])},
  ]};
  const requested = [];
  globalThis.fetch = async url => {
    const path = new URL(url, "https://example.test").pathname;
    requested.push(path);
    if (path === "/data/sectors/daily/2024-02-29.json.gz") return new Response(gzipSync(JSON.stringify({...save, key})));
    if (path === "/data/sectors/profiles.json.gz") return Response.json({encoding: "sector-profiles-v1", keys: [key], profiles});
    if (path === "/data/stock-history/005930.KS.delta-v2.json.gz") return Response.json(history);
    assert.fail(`Unexpected request ${path}`);
  };
  try {
    assert.deepEqual(prices.returnReferenceDates(date), {day: "2024-02-28", week: "2024-02-22", month: "2024-01-29", quarter: "2023-11-29", year: "2023-02-28"});
    assert.equal(prices.returnReferenceDates("2024-03-31").month, "2024-02-29");
    const value = await client.getSectorSnapshot(date);
    assert.equal(value.stocks[0].price, 999);
    assert.deepEqual(requested, ["/data/sectors/daily/2024-02-29.json.gz", "/data/sectors/profiles.json.gz"]);
    for (const row of value.stocks) assert.ok(Object.values(row.returns).every(item => item === null));
    const selected = await prices.loadSectorReturns(value, [value.stocks[0]], new AbortController().signal);
    assert.equal(requested.at(-1), "/data/stock-history/005930.KS.delta-v2.json.gz");
    assert.equal(requested.length, 3);
    assert.equal(selected.stocks[0].returns.year, 50);
    assert.ok(Math.abs(selected.stocks[0].change_pct - (150 / 140 - 1) * 100) < 1e-10);
    const live = {...snapshot("2024-03-01", "005930.KS", 120), source: "TradingView"};
    const source = {ticker, currency: "KRW", fetched_at: "2024-02-29T04:00:00Z",
      history: dates.map((day, i) => ({date: day, adjusted_close: i === dates.length - 1 ? 999 : 100})),
      sector_quotes: [["2024-01-29", 80], ["2024-02-22", 80], ["2024-02-28", 80], [date, 100]]};
    const [computed] = prices.priceSectorMembers(live, live.stocks, [source]);
    assert.ok(Math.abs(computed.returns.day - 20) < 1e-10);
    assert.equal(computed.returns.year, 50);
  } finally { globalThis.fetch = original; }
});

test("the opening lists get price-derived returns from one matching sector artifact", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sector-returns-"));
  const original = globalThis.fetch;
  try {
    const current = {...snapshot("2026-10-25", "005930.KS", 120), source: "TradingView"};
    const stale = stock("000660.KS", "2026-10-24", 110);
    current.stocks.push(stale);
    const history = {ticker: "005930.KS", currency: "KRW", prices: [["2026-10-23", 100, 100]],
      sector_quotes: [["2026-09-25", 80], ["2026-10-23", 100]]};
    await writeFile(join(directory, "005930.KS.json.gz"), gzipSync(JSON.stringify(history)));
    assert.equal(await publishSectorReturns(current, directory, directory), 1);
    const saved = await readFile(join(directory, "returns.json.gz"));
    const data = JSON.parse(gunzipSync(saved));
    assert.ok(Math.abs(data.returns["005930.KS"][0] - 20) < 1e-10);
    assert.equal(data.returns["005930.KS"][2], 50);
    assert.equal(data.returns["000660.KS"], undefined);
    const paths = [];
    globalThis.fetch = async url => {
      const path = new URL(url, "https://example.test").pathname;
      paths.push(path);
      if (path.endsWith("/returns.json.gz")) return new Response(saved);
      assert.equal(path, "/data/sectors/index.json.gz");
      return Response.json(current);
    };
    const loaded = await client.getSectorData();
    assert.deepEqual(paths, ["/data/sectors/index.json.gz", "/data/sectors/returns.json.gz"]);
    assert.ok(Math.abs(loaded.stocks[0].change_pct - 20) < 1e-10);
    assert.equal(loaded.stocks[0].returns.month, 50);
    const updated = {...current, fetched_at: "2026-10-25T06:31:00Z"};
    globalThis.fetch = async url => url.includes("returns.json.gz") ? new Response(saved) : Response.json(updated);
    assert.equal((await client.getSectorData()).stocks[0].returns.day, null);
  } finally {
    globalThis.fetch = original;
    await rm(directory, {recursive: true, force: true});
  }
});

test("latest sector artifact gzip preserves original byte precision and leaves source data separate",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"sector-public-gzip-"));
  try {
    const target=join(directory,"data/sectors");await mkdir(target,{recursive:true});
    const bytes=Buffer.from('{"amount":9007199254740993,"price":1.1234567890123456789,"name":"한국","missing":null}\n');
    await writeFile(join(target,"index.json"),bytes);
    await compactPublicData(directory);
    assert.deepEqual(gunzipSync(await readFile(join(target,"index.json.gz"))),bytes);
    await assert.rejects(()=>readFile(join(target,"index.json")),{code:"ENOENT"});
  } finally {await rm(directory,{recursive:true,force:true});}
});

test("report whitespace compaction keeps exact numerical tokens, escaped quotes and spaces inside strings",()=>{
  const raw=Buffer.from(String.raw`{
    "amount": 9007199254740993,
    "price": 1.1234567890123456789,
    "exponent": 1.000e+20,
    "label": "한국 주식 \"quoted\" \\ path",
    "rows": [null, -0.0, true, {"name": "  two spaces  "}]
  }`);
  const output=compactJsonWhitespace(raw);
  assert.deepEqual(JSON.parse(output),JSON.parse(raw));
  for(const token of ['9007199254740993','1.1234567890123456789','1.000e+20','-0.0','  two spaces  '])assert.ok(output.toString().includes(token));
  assert.ok(output.length<raw.length);
});
