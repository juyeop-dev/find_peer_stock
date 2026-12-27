import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {gzipSync} from "node:zlib";
import ts from "typescript";
const source=(await readFile(new URL("../src/dataClient/investorDataClient.ts",import.meta.url),"utf8")).replace('import { requestOriginal } from "./liveStockDataClient";','const requestOriginal = (...args) => globalThis.mockInvestorOriginal(...args);');
const js=ts.transpileModule(source.replace('import { readPart } from "./snapshotCache";','const readPart=(...args)=>globalThis.mockReadPart(...args);'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText.replaceAll('import.meta.env.BASE_URL','"/"');
const {validateInvestorDay,investorTotals,investorMoney,getInvestorData,investorRecords}=await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
const archive=JSON.parse(await readFile(new URL("../../data/investors/index.json",import.meta.url),"utf8"));
test("year parts cover the selected date and visible month while keeping all calendar dates",async t=>{
  const {history,...metadata}=archive, paths=[];
  const sessions=history.map(row=>[row.date,row.fetched_at,row.markets.length]);
  const files=Object.fromEntries(history.map(row=>[row.date.slice(0,4),"version"]));
  t.mock.method(globalThis,"fetch",async()=>new Response(gzipSync(JSON.stringify({...metadata,sessions,files}))));
  globalThis.mockReadPart=async path=>{
    paths.push(path);
    return history.filter(row=>path.includes(row.date.slice(0,4)));
  };
  try {
    const signal=new AbortController().signal;
    const selected=await getInvestorData(signal,false,"2007-01-02","2008");
    assert.deepEqual(paths,["investors/2007.json.gz","investors/2008.json.gz"]);
    assert.equal(selected.history.length,494);
    assert.equal(selected.latest_date,archive.latest_date);
    assert.equal(investorRecords(selected).length,history.length);
  } finally {delete globalThis.mockReadPart;}
});
test("archived days pair both indices and distinguish unavailable flows",()=>{
  archive.history.forEach(validateInvestorDay);
  assert.equal(archive.history.filter(row=>row.date.startsWith("2024-")).length,244);
  assert.equal(archive.history.filter(row=>row.date.startsWith("2023-")).length,245);
  assert.equal(archive.history.filter(row=>row.date.startsWith("2022-")).length,246);
  assert.equal(archive.history.filter(row=>row.date.startsWith("2021-")).length,248);
  assert.equal(archive.history.filter(row=>row.date.startsWith("2020-")).length,248);
  assert.equal(archive.history.filter(row=>row.date.startsWith("2019-")).length,246);
  assert.equal(archive.history.filter(row=>row.date.startsWith("2018-")).length,244);
  assert.equal(archive.history.filter(row=>row.date.startsWith("2017-")).length,243);
  assert.equal(archive.history.filter(row=>row.date.startsWith("2016-")).length,246);
  assert.equal(archive.history.filter(row=>row.date.startsWith("2015-")).length,248);
  assert.equal(archive.history.filter(row=>row.date.startsWith("2014-")).length,245);
  assert.equal(archive.history.filter(row=>row.date.startsWith("2013-")).length,247);
  assert.equal(archive.history.filter(row=>row.date.startsWith("2012-")).length,248);
  assert.equal(archive.history.filter(row=>row.date.startsWith("2011-")).length,248);
  assert.equal(archive.history.filter(row=>row.date.startsWith("2010-")).length,251);
  assert.equal(archive.history.filter(row=>row.date.startsWith("2009-")).length,253);
  assert.equal(archive.history.filter(row=>row.date.startsWith("2008-")).length,248);
  assert.equal(archive.history.filter(row=>row.date.startsWith("2007-")).length,246);
  for (const [year,count] of [[1998,292],[1999,249],[2000,241],[2001,246],[2002,244],[2003,247],[2004,249],[2005,249],[2006,247]]) {
    assert.equal(archive.history.filter(row=>row.date.startsWith(year+"-")).length,count);
  }
  assert.equal(archive.history[0].date,"1998-01-03");
  assert.deepEqual(investorTotals(archive.history[0],"all"),[]);
  const missing=structuredClone(archive.history[0]);
  delete missing.markets[0].flow_unavailable;
  assert.throws(()=>validateInvestorDay(missing));
  const anomaly=archive.history.find(row=>row.date==="2015-10-08").markets.find(row=>row.market==="KOSDAQ");
  assert.equal(anomaly.market_net_difference,45000000);
  assert.ok(anomaly.source_warning);
});
test("whole-market totals sum money, never indices or percentages, and invalid pairs fail",()=>{
  const row=archive.history.find(day=>day.date==="2005-01-03"),total=investorTotals(row,"all");
  for(const value of total)for(const key of ["buy","sell","net"])assert.equal(value[key],row.markets.reduce((sum,market)=>sum+market.investors.find(other=>other.key===value.key)[key],0));
  const bad=structuredClone(row);bad.markets[0].index.date="2024-01-03";assert.throws(()=>validateInvestorDay(bad));
  assert.throws(()=>investorTotals(row,"unknown"));
  assert.equal(investorMoney(0,true),"0.00");assert.equal(investorMoney(-123e8,true),"-123.00");
});
test("original refresh retains all past records and rejects a response for another requested day",async()=>{
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async()=>new Response(gzipSync(JSON.stringify(archive)));
  globalThis.mockInvestorOriginal=async()=>({...structuredClone(archive.history[0]),fetched_at:new Date().toISOString(),source_fetched_at:new Date().toISOString()});
  const signal=new AbortController().signal;
  try {
    const before=await getInvestorData(signal),after=await getInvestorData(signal,true,archive.history[0].date);
    assert.equal(after.history.length,before.history.length);assert.equal(after.latest_date,before.latest_date);assert.ok(after.source_fetched_at);
    await assert.rejects(()=>getInvestorData(signal,true,"2024-01-03"),/일치/);
  } finally {globalThis.fetch=originalFetch;delete globalThis.mockInvestorOriginal;}
});
