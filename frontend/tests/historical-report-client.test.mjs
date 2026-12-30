import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import ts from 'typescript';

const source=await readFile(new URL('../src/dataClient/staticStockDataClient.ts',import.meta.url),'utf8');
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText
  .replace(/^import .*;\r?\n/gm,'').replaceAll('import.meta.env.BASE_URL','"/"');
const code='const calendarPart=(_market,_path,legacy)=>legacy(),liveReportFor=()=>null,liveQuoteFor=()=>undefined,liveDetailFor=()=>undefined,applySemiconductor=value=>value;\n'+js;
const client=await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

test('calendar polling shares reads, preserves corrections, handles partial publication and cancellation',async t=>{
  const source=await readFile(new URL('../src/dataClient/snapshotCache.ts',import.meta.url),'utf8');
  const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText
    .replaceAll('import.meta.env.BASE_URL','"/"');
  const {calendarPart}=await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
  const path='new-highs/korea.json.gz', original=gzipSync('{"count":1}'), correction=gzipSync('{"count":2}');
  let published=original, data=original, reads=0, versions=0;
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.includes('versions/')){
      versions++;
      return Response.json({[path]:createHash('sha256').update(published).digest('hex')});
    }
    reads++;
    return new Response(data);
  });
  const load=(signal,force=false)=>calendarPart('korea',path,()=>assert.fail('unexpected fallback'),signal,force);
  const controller=new AbortController();
  const cancelled=load(controller.signal), first=load(), second=load();
  controller.abort();
  await assert.rejects(cancelled,{name:'AbortError'});
  const saved=await first;
  assert.equal(await second,saved);
  assert.equal(versions,1);
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  now+=60000;
  assert.equal(await load(),saved);
  assert.equal(versions,2);
  assert.equal(reads,1);
  published=correction;
  now+=60000;
  await assert.rejects(load(),/버전/);
  assert.deepEqual(saved,{count:1});
  data=correction;
  assert.deepEqual(await load(),{count:2});
  assert.deepEqual(await load(undefined,true),{count:2});
  assert.equal(reads,4);
});
const sample={market:'taiwan',date:'2021-04-06',entries:[{ticker:'2330.TW',name:'原本',price:123.4567890123,change_pct:0,profit:-7}]};

test('calendar stock observations preserve exact prices and currencies through gzip, decoded hosts and JSON fallback',async()=>{
  const oldFetch=globalThis.fetch,oldWindow=globalThis.window;globalThis.window=globalThis;
  const value={market:'europe',ticker:'EURONEXT:MC',history:[{date:'2016-01-04',close:123.4567890123,currency:'EUR'}]};
  try {
    for(const encoded of [true,false]) {
      const calls=[];
      globalThis.fetch=async url=>{calls.push(url);return new Response(encoded?gzipSync(JSON.stringify(value)):JSON.stringify(value));};
      assert.deepEqual(await client.getCalendarStockPrices('europe','EURONEXT:MC'),value);
      assert.match(calls[0],/calendar-stocks\/europe\/EURONEXT~3AMC\.json\.gz\?/);
    }
    const calls=[];
    globalThis.fetch=async url=>{calls.push(url);return url.includes('.json.gz?')?new Response('',{status:404}):Response.json(value);};
    assert.deepEqual(await client.getCalendarStockPrices('europe','EURONEXT:MC'),value);
    assert.equal(calls.length,2);
  } finally {globalThis.fetch=oldFetch;globalThis.window=oldWindow;}
});

test('yearly calendar aggregates decode exact compressed data and retain legacy JSON fallback',async()=>{
  const oldFetch=globalThis.fetch,oldWindow=globalThis.window;globalThis.window=globalThis;
  const value={schema_version:1,kind:'new-highs',market:'taiwan',year:'2017',months:[]};
  try {
    const calls=[];
    globalThis.fetch=async url=>{calls.push(url);return new Response(gzipSync(JSON.stringify(value)));};
    assert.deepEqual(await client.getCalendarHistory('new-highs','taiwan','2017'),value);
    assert.match(calls[0],/history\/taiwan\/2017\.json\.gz\?/);
    calls.length=0;
    globalThis.fetch=async url=>{calls.push(url);return url.includes('.json.gz?')?new Response('',{status:404}):Response.json(value);};
    assert.deepEqual(await client.getCalendarHistory('new-highs','taiwan','2017'),value);
    assert.equal(calls.length,2);
  } finally {globalThis.fetch=oldFetch;globalThis.window=oldWindow;}
});

test('historical reports decode gzip and already decoded host responses without changing precision or Unicode',async()=>{
  const oldFetch=globalThis.fetch,oldWindow=globalThis.window;globalThis.window=globalThis;
  try {
    for(const day of ["2021-04-06","2026-06-30","2026-09-30","2026-10-31"]) for(const encoded of [true,false]) {
      const value={...sample,date:day};
      const requests=[];
      globalThis.fetch=async url=>{requests.push(url);return new Response(encoded?gzipSync(JSON.stringify(value)):JSON.stringify(value));};
      assert.deepEqual(await client.getNewHighReport('taiwan',day),value);
      assert.equal(requests.length,1);assert.ok(requests[0].includes(day+'.json.gz?'));
    }
  } finally {globalThis.fetch=oldFetch;globalThis.window=oldWindow;}
});

test('legacy JSON remains readable after a gzip miss and recent completed Korean turnover stays JSON',async()=>{
  const oldFetch=globalThis.fetch,oldWindow=globalThis.window;globalThis.window=globalThis;
  try {
    const calls=[];
    globalThis.fetch=async url=>{calls.push(url);return url.includes('.json.gz?')?new Response('',{status:404}):Response.json(sample);};
    assert.deepEqual(await client.getNewHighReport('taiwan','2021-04-06'),sample);
    assert.equal(calls.length,2);assert.match(calls[1],/2021-04-06\.json\?/);
    calls.length=0;await client.getTurnoverReport('korea','2026-11-05');
    assert.equal(calls.length,1);assert.match(calls[0],/korea\/2026_11\/2026-11-05\.json\?/);
  } finally {globalThis.fetch=oldFetch;globalThis.window=oldWindow;}
});

test('corrupt compressed observations fail instead of silently producing an empty daily report',async()=>{
  const oldFetch=globalThis.fetch,oldWindow=globalThis.window;globalThis.window=globalThis;
  try {globalThis.fetch=async()=>new Response(new Uint8Array([0x1f,0x8b,0,0]));await assert.rejects(()=>client.getNewHighReport('taiwan','2021-04-06'));}
  finally {globalThis.fetch=oldFetch;globalThis.window=oldWindow;}
});


test('semiconductor snapshots decode gzip and host-decoded responses, with legacy JSON fallback',async()=>{
  const oldFetch=globalThis.fetch,oldWindow=globalThis.window;globalThis.window=globalThis;
  const value={schema_version:1,stocks:[],source:{label:'original'},precise:1.1234567890123};
  try {
    for(const encoded of [true,false]) {
      globalThis.fetch=async()=>new Response(encoded?gzipSync(JSON.stringify(value)):JSON.stringify(value));
      assert.deepEqual(await client.getSemiconductorData(),value);
    }
    const calls=[];
    globalThis.fetch=async url=>{calls.push(url);return url.includes('.json.gz?')?new Response('',{status:404}):Response.json(value);};
    assert.deepEqual(await client.getSemiconductorData(),value);assert.equal(calls.length,2);
  } finally {globalThis.fetch=oldFetch;globalThis.window=oldWindow;}
});

test('new-high caps match exchange and ticker, retry only failures, and retain dated fallbacks', async () => {
  const source = await readFile(new URL('../src/dataClient/newHighMarketCaps.ts',import.meta.url),'utf8');
  const js = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText
    .replace(/^import .*;\r?\n/gm,'');
  const mock = 'export let requestOriginal; export function setRequest(fn){requestOriginal=fn;}\n';
  const {capFor, loadMarketCaps, setRequest} = await import('data:text/javascript;base64,'+Buffer.from(mock+js).toString('base64'));
  const signal = new AbortController().signal;
  const ny = {ticker:'ABC', exchange:'NYSE',session_close:42};
  const london = {ticker:'ABC',exchange:'LSE'};
  const missing = {ticker:'XYZ',exchange:'NASDAQ'};
  const stocks = [ny,london,missing,ny];
  const calls = [];
  const fetched_at = new Date().toISOString();
  setRequest(async body => {
    calls.push(body.stocks);
    assert.equal(body.kind,'market-caps');
    return calls.length === 1
      ? {fetched_at,items:[{...ny,market_cap:200,market_cap_currency:'USD'},
          {...missing,market_cap:0,market_cap_currency:'USD'}],failed:[london]}
      : {fetched_at,items:[{...london,market_cap:100,market_cap_currency:'GBP'}]};
  });
  assert.equal(capFor(ny).status,'pending');
  const results = await loadMarketCaps(stocks,signal);
  assert.deepEqual(calls.map(c=>c.length),[3,1]);
  assert.deepEqual(calls[1],[london]);
  assert.equal(capFor(ny,results).market_cap,200);
  assert.equal(capFor(london,results).market_cap_currency,'GBP');
  assert.equal(capFor(missing,results).status,'missing');
  assert.equal(ny.session_close,42);
  await loadMarketCaps(stocks,signal);
  assert.equal(calls.length,2);
  setRequest(async () => {throw new Error('offline');});
  const offline = await loadMarketCaps(stocks,signal,true);
  assert.equal(capFor(ny,offline).status,'previous');
  assert.equal(capFor(missing,offline).status,'failed');
  assert.equal(capFor({...missing,market_cap:20,market_cap_currency:'USD'},offline).status,'previous');
  const many = Array.from({length:151},(_,i)=>({ticker:'T'+i,exchange:'NASDAQ'}));
  const sizes = [];
  setRequest(async ({stocks}) => {
    sizes.push(stocks.length);
    return {fetched_at,items:stocks.map(s=>({...s,market_cap:10,market_cap_currency:'USD'}))};
  });
  assert.equal((await loadMarketCaps(many,signal)).size,151);
  assert.deepEqual(sizes,[150,1]);
  const controller = new AbortController();
  setRequest(async () => {controller.abort(); return {fetched_at,items:[]};});
  assert.equal((await loadMarketCaps(many,controller.signal,true)).size,0);
});
