import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {gzipSync} from "node:zlib";
import ts from "typescript";

let source = await readFile(new URL("../src/dataClient/stockInformationClient.ts", import.meta.url), "utf8");
const profiles = JSON.parse(await readFile(new URL("../../data/seed/company_profiles.json", import.meta.url), "utf8"));
source = source.replace('import companyProfiles from "../../../data/seed/company_profiles.json";', `const companyProfiles = ${JSON.stringify(profiles)};`);
source = source.replace('import { requestOriginal, rememberInformationQuote } from "./liveStockDataClient";', 'const requestOriginal = () => { throw new Error("unexpected network"); }; const rememberInformationQuote = () => {};');
source = source.replaceAll('import.meta.env.BASE_URL','"/"');
const javascript = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022}}).outputText;
const {mergeInformation,decodePublishedInformation,getStockInformation} = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`);
const statement = (period_end, currency, revenue) => ({type:"quarterly",period_end,currency,revenue,source:"fixture"});

test("calendar indicators use actual period closes, isolate gaps and mark short windows", async () => {
  const src = await readFile(new URL("../src/dataClient/periodIndicators.ts", import.meta.url), "utf8");
  const js = ts.transpileModule(src, {compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022}}).outputText;
  const {periodIndicators, margin} = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
  const points = [["1998-01-03",8],["1998-03-30",10],["1998-06-30",15],["1998-12-28",12],["1999-03-31",11]]
    .map(([date,close]) => ({date,close}));
  const quarters = periodIndicators(points,"quarterly");
  assert.equal(quarters[2].change,50);
  assert.equal(quarters[1].change,null);
  assert.equal(quarters[0].low,11);
  assert.equal(quarters[0].partial,false);
  assert.equal(quarters[3].partial,true);
  assert.equal(periodIndicators(points,"annual")[1].close,12);
  assert.equal(periodIndicators(points,"semiannual")[2].close,15);
  assert.equal(margin(0,100),0);
  assert.equal(margin(-10,100),-10);
  assert.equal(margin(5,0),null);
});

test("compressed and host-decoded financial archives retain Unicode, zero, losses and original precision", async () => {
  const value={ticker:"LEGACY",fetched_at:"2026-10-30T00:00:00Z",quote:null,metrics:{per:0},financials:[statement("2018-03-31","TWD",-123.123456789)],warnings:["확인된 원본만 표시"]};
  const body=JSON.stringify(value);
  assert.deepEqual(await decodePublishedInformation(new Response(gzipSync(body))),value);
  assert.deepEqual(await decodePublishedInformation(new Response(body)),value);
  const original=globalThis.fetch,requests=[];
  globalThis.fetch=async url=>{requests.push(url);return String(url).includes('.json.gz')?new Response('',{status:404}):Response.json(value);};
  try {
    assert.deepEqual(JSON.parse(JSON.stringify(await getStockInformation("LEGACY"))),value);
    assert.equal(requests.length,2);
    assert.ok(requests[0].includes('.json.gz')&&requests[1].includes('.json?'));
  } finally {globalThis.fetch=original;}
  await assert.rejects(decodePublishedInformation(new Response(Buffer.from([0x1f,0x8b,1,2]))));
});

test("an unavailable older provider period cannot reset coverage of retained reported financials to zero", () => {
  for (const year of [1998, 1999, 2000, 2001, 2002, 2003, 2004, 2005, 2006, 2007, 2008, 2009, 2010, 2015, 2016, 2017, 2018, 2019, 2021]) {
  const coverage={start:`${year}-01-01`,end:`${year}-12-31`,periods:1,annual_periods:1,quarterly_periods:0,note:"reported only"};
  const older={...statement(`${year}-12-31`,"USD",100),type:"annual"};
  const previous={metrics:{},financials:[older],[`historical_${year}_coverage`]:coverage};
  const fresh={metrics:{},financials:[statement("2025-03-31","USD",200)],[`historical_${year}_coverage`]:{...coverage,periods:0,annual_periods:0}};
  const result=mergeInformation(previous,fresh);
  assert.deepEqual(result.financials[0],older);
  assert.equal(result[`historical_${year}_coverage`].periods,1);
  assert.equal(result[`historical_${year}_coverage`].annual_periods,1);
  }
});
test("refresh preserves older reported periods while replacing a revised period and its reporting currency", () => {
  const old = {metrics:{eps:20},metrics_currency:"TWD",financials:[statement("2025-03-31","TWD",100),statement("2025-06-30","TWD",200)]};
  const result = mergeInformation(old,{metrics:{eps:null},metrics_currency:"USD",financials:[statement("2025-06-30","USD",7),statement("2025-09-30","USD",8)]});
  assert.equal(result.financials.length,3);
  assert.equal(result.financials[0].currency,"TWD");
  assert.equal(result.financials[1].currency,"USD");
  assert.equal(result.financials[1].revenue,7);
  assert.equal(result.metrics.eps,undefined,"A TWD EPS must not survive under a USD currency label");
});
test("UTC original quotes supersede older KST snapshots across midnight", async () => {
  const source = (await readFile(new URL("../src/dataClient/liveStockDataClient.ts", import.meta.url), "utf8"))
    .replace("import.meta.env.VITE_LIVE_API_URL", "undefined")
    .replace('from "../../../shared/verified-stock-history.mjs"', `from "${new URL("../../shared/verified-stock-history.mjs", import.meta.url)}"`);
  const javascript = ts.transpileModule(source, {compilerOptions: {module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
  const {rememberInformationQuote,applyQuote,applyIndex} = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`);
  rememberInformationQuote({ticker:"TEST",price:2,market_cap:20,currency:"USD",fetched_at:"2026-10-19T15:01:00Z"});
  const before = {ticker:"TEST",price:1,fetched_at:"2026-10-20T00:00:00+09:00"};
  assert.equal(applyQuote(before).price,2);
  assert.equal(applyIndex({generated_at:before.fetched_at,stocks:[{ticker:"TEST",market_cap:10}]}).stocks[0].market_cap,20);
  rememberInformationQuote({ticker:"TEST",price:0.5,fetched_at:"2026-10-19T14:59:00Z"});
  assert.equal(applyQuote(before).price,2);
  rememberInformationQuote({ticker:"TEST",price:0.25,status:"stale",provider_time:"2026-09-01T00:00:00Z",fetched_at:"2026-10-19T16:00:00Z"});
  assert.equal(applyQuote(before).price,2,"An old source bar must not overwrite a newer price just because it was queried later");
  rememberInformationQuote({ticker:"TEST",price:3,status:"ok",provider_time:"2026-12-11T20:20:23+09:00",fetched_at:"2026-12-11T21:00:00+09:00"});
  rememberInformationQuote({ticker:"TEST",price:2,status:"ok",provider_time:"2026-12-08T15:30:00+09:00",fetched_at:"2026-12-11T21:01:00+09:00"});
  assert.equal(applyQuote(before).price,3,"A late response must not roll back a newer trading timestamp");
  const closed = {ticker:"FSEA",price:17.25,currency:"USD",source:"Nasdaq 정규장",status:"stale",
    provider_date:"2026-09-30",fetched_at:"2026-12-13T05:00:00Z"};
  const invalid = {...closed,source:"Yahoo Finance daily chart (spark)",provider_date:"2026-10-05"};
  rememberInformationQuote(invalid);
  rememberInformationQuote(closed);
  rememberInformationQuote({...invalid,fetched_at:"2026-12-13T05:01:00Z"});
  const selected = applyQuote(invalid);
  assert.equal(selected.provider_date,closed.provider_date);
  assert.equal(selected.source,closed.source);
  const wrongUnit = {ticker:"LSE:KAKU",price:0.925,currency:"USD",status:"ok",fetched_at:"2026-12-13T05:02:00Z"};
  rememberInformationQuote(wrongUnit);
  rememberInformationQuote({...wrongUnit,price:92.5,currency:"GBX",fetched_at:"2026-12-13T05:00:00Z"});
  rememberInformationQuote({...wrongUnit,fetched_at:"2026-12-13T05:03:00Z"});
  assert.equal(applyQuote(wrongUnit).currency,"GBX");
  assert.equal(applyQuote(wrongUnit).price,92.5);
});
