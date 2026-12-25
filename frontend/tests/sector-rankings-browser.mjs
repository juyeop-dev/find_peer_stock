import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import ts from "typescript";
import { expandSectorWeek, sectorWeekStart } from "../../shared/sector-week.mjs";
import { expandSectorDay } from "../../shared/sector-day.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const rankingSource = await readFile(new URL("../src/dataClient/sectorRankings.ts", import.meta.url), "utf8");
const rankingJs = ts.transpileModule(rankingSource, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { classifiedSectorStock } = await import(`data:text/javascript;base64,${Buffer.from(rankingJs).toString("base64")}`);
const base = process.env.STOCK_SITE_BASE_URL ?? "http://127.0.0.1:4173";
const browserPath = process.env.BROWSER_PATH ?? ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium", "/usr/bin/google-chrome"].find(existsSync);
assert.ok(browserPath, "Set BROWSER_PATH to Chromium.");
const profile = await mkdtemp(join(tmpdir(), "stock-information-production-"));
const browser = spawn(browserPath, ["--headless=new", "--disable-gpu", "--no-sandbox", "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], {windowsHide:true,stdio:"ignore"});
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate, message) {
  const end = Date.now() + 60000;
  while (Date.now() < end) {if (await predicate()) return; await delay(100);}
  throw new Error(message);
}
let socket, send;
try {
  await until(() => existsSync(join(profile, "DevToolsActivePort")), "Chrome debugger did not start");
  const [port] = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split(/\r?\n/);
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(targets.find(target => target.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {socket.addEventListener("open", resolve, {once:true});socket.addEventListener("error",reject,{once:true});});
  let sequence = 0;
  const pending = new Map(), exceptions = [], requests = new Map(), statuses = [], chartRequests = [];
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails);
    if (message.method === "Network.requestWillBeSent") {
      const chart = new URL(message.params.request.url).pathname.match(/\/data\/stock-history\/([0-9A-Z]{6}\.(?:KS|KQ))(?:\.delta-v[12])?\.json(?:\.gz)?$/);
      if (chart) chartRequests.push(chart[1]);
    }
    if (message.method === "Network.requestWillBeSent" && message.params.request.postData) {
      try {const body = JSON.parse(message.params.request.postData);if (["information","history","sectors"].includes(body.kind)) requests.set(message.params.requestId,body.kind);} catch {}
    }
    if (message.method === "Network.responseReceived" && requests.has(message.params.requestId)) statuses.push({kind:requests.get(message.params.requestId),status:message.params.response.status});
    const task = pending.get(message.id);
    if (!task) return;
    pending.delete(message.id);clearTimeout(task.timer);
    message.error ? task.reject(new Error(message.error.message)) : task.resolve(message.result);
  });
  send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => {pending.delete(id);reject(new Error(`${method} timeout`));},10000);
    pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));
  });
  const evaluate = async expression => {
    const result = await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
  };
  await send("Runtime.enable");await send("Network.enable");

  const waitRows = () => until(() => evaluate("document.querySelectorAll('.sectorRankingTable > tbody > tr[data-sector]').length>50"), "Sector rows did not load");
  await send("Page.navigate",{url:base+"/sectors"});
  await waitRows();
  assert.deepEqual(chartRequests, [], "Listing the most recent day must not request prices");

  assert.equal(await evaluate("document.querySelector('[aria-label=\"등락률 계산 방식\"]').value"), "cap");
  await evaluate("[...document.querySelectorAll('tr[data-sector]')].find(row=>row.dataset.sector.endsWith('Refining & Holdings')).querySelector('.sectorNameButton').click()");
  await until(() => evaluate("document.querySelectorAll('.sectorMemberTable tbody tr').length === 4"), "Reviewed refinery members did not load");
  const refineryCodes = await evaluate("[...document.querySelectorAll('.sectorMemberTable .semiStockLink span')].map(node=>node.innerText).sort()");
  assert.deepEqual(refineryCodes, ["010950", "078930", "096770", "267250"]);
  await until(() => evaluate("[...document.querySelectorAll('.sectorMemberTable tbody tr')].every(row=>Number.isFinite(parseFloat(row.children[3].innerText)))"), "Selected refinery returns did not load");
  assert.deepEqual([...new Set(chartRequests)].sort(), refineryCodes.map(code => code + ".KS"));
  const refineryMean = await evaluate("[...document.querySelectorAll('.sectorMemberTable tbody tr')].reduce((sum,row)=>sum+parseFloat(row.children[3].innerText),0)/4");
  await evaluate("(()=>{const select=document.querySelector('[aria-label=\"등락률 계산 방식\"]');select.value='equal';select.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await until(() => evaluate("new URL(location.href).searchParams.get('weight') === 'equal'"), "Weighting choice was not saved in the URL");
  assert.ok(Math.abs(await evaluate("parseFloat(document.querySelector('.sectorSelectedReturn').innerText)") - refineryMean) < .02);
  await evaluate("(()=>{const select=document.querySelector('[aria-label=\"등락률 계산 방식\"]');select.value='cap';select.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('tr.selected .sectorNameButton').click();})()");

  await until(()=>evaluate("document.querySelectorAll('.sectorCalendarGrid button:not(:disabled)').length>=2"),'Calendar records did not load');
  const calendar=await(await fetch(base+'/data/sectors/calendar.json')).json();
  const historic=calendar.records.find(record=>record.date!==calendar.latest_date);
  assert.ok(historic,'No genuine historical snapshot is available for verification');
  await evaluate(`(()=>{const input=document.querySelector('.sectorCalendarNavigation input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(historic.date.slice(0,7))});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const beforeDate = chartRequests.length;
  await evaluate(`document.querySelector('.sectorCalendarGrid button[data-date="${historic.date}"]').click()`);
  await until(()=>evaluate(`document.querySelector('.sectorSummary strong')?.innerText===${JSON.stringify(historic.date)}`),'Historical ranking did not load');
  let sourceResponse=await fetch(base+'/data/sectors/daily/'+historic.date+'.json.gz');
  if (sourceResponse.status===404) sourceResponse=await fetch(base+'/data/sectors/weekly/'+sectorWeekStart(historic.date)+'.json.gz');
  const sourceBytes=await sourceResponse.arrayBuffer(),sourceMagic=new Uint8Array(sourceBytes,0,Math.min(2,sourceBytes.byteLength));
  const sourceText=sourceMagic[0]===0x1f&&sourceMagic[1]===0x8b?await new Response(new Blob([sourceBytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text():new TextDecoder().decode(sourceBytes);
  const packedSnapshot=JSON.parse(sourceText);
  const profileResponse = packedSnapshot.encoding==='sector-day-v1' ? await fetch(base+'/data/sectors/profiles.json.gz') : null;
  const profileBytes = profileResponse ? Buffer.from(await profileResponse.arrayBuffer()) : null;
  const profiles = profileBytes && JSON.parse(profileBytes[0]===0x1f && profileBytes[1]===0x8b ? gunzipSync(profileBytes) : profileBytes);
  const sourceSnapshot=profiles ? expandSectorDay(packedSnapshot,profiles) : packedSnapshot.encoding==='sector-week-v1' ? expandSectorWeek(packedSnapshot,historic.date) : packedSnapshot;
  assert.equal(chartRequests.length, beforeDate, "Changing dates must wait for a new sector selection");
  const sourceStocks=sourceSnapshot.stocks ?? sourceSnapshot.stock_rows.map(([shape,...fields])=>Object.fromEntries(sourceSnapshot.stock_fields[shape].map((key,i)=>[key,fields[i]])));
  if (sourceSnapshot.historical_metrics) {
    assert.equal(await evaluate("document.body.innerText.includes('당시 시가총액이 없어')"), false);
  }
  await evaluate("document.querySelector('.sectorNameButton').click()");
  await until(()=>evaluate("Boolean(document.querySelector('.sectorExpansionRow .sectorMemberTable'))"),'Inline sector members did not expand');
  const expanded=await evaluate("(()=>{const row=document.querySelector('.sectorRankingTable tr.selected');return {key:row.dataset.sector,inline:row.nextElementSibling.classList.contains('sectorExpansionRow'),count:document.querySelectorAll('.sectorMemberTable tbody tr').length,code:document.querySelector('.sectorMemberTable .semiStockLink span').innerText,price:document.querySelector('.sectorMemberTable tbody tr .stockPriceValue').innerText};})()");
  const [parent,industry]=expanded.key.split('\t');
  const expectedMembers=sourceStocks.map(classifiedSectorStock).filter(stock=>stock.date===historic.date&&stock.sector===parent&&stock.industry===industry);
  assert.equal(expanded.inline,true);assert.equal(expanded.count,Math.min(30,expectedMembers.length));
  assert.equal(Number(expanded.price.replace(/[^0-9.]/g,'')),expectedMembers.find(stock=>stock.code===expanded.code).price);
  const sourceBefore=statuses.filter(item=>item.kind==='sectors').length;
  await evaluate("document.querySelector('.refreshButton').click()");
  await until(()=>evaluate("!document.querySelector('.refreshButton').disabled"),'Historical reload did not finish');
  assert.equal(statuses.filter(item=>item.kind==='sectors').length,sourceBefore,'Reloading history must not replace it with current original prices');
  assert.equal(await evaluate("document.querySelector('.sectorSummary strong').innerText"),historic.date);
  await evaluate("document.querySelector('.sectorRankingTable tr.selected .sectorRepresentative').click()");
  await until(()=>evaluate("Boolean(document.querySelector('.marketStockPage h1')) && Boolean(document.querySelector('.marketStockSnapshot dl'))"),'Historical stock detail did not load');
  assert.equal(await evaluate("new URL(location.href).searchParams.get('date')"),historic.date);
  assert.equal(await evaluate("[...document.querySelectorAll('.marketStockSnapshot dl > div')].find(item=>item.querySelector('dt').innerText==='기록일').querySelector('dd').innerText"),historic.date);
  await evaluate("document.querySelector('.semiBreadcrumb a').click()");
  await until(()=>evaluate(`document.querySelector('.sectorSummary strong')?.innerText===${JSON.stringify(historic.date)} && Boolean(document.querySelector('.sectorExpansionRow'))`),'Historical detail did not restore the selected date and open sector');
  await evaluate("document.querySelector('.sectorCalendarHeading button').click()");
  await until(()=>evaluate(`document.querySelector('.sectorSummary strong')?.innerText===${JSON.stringify(calendar.latest_date)}`),'Return to latest failed');
  await until(()=>evaluate("!document.querySelector('.sectorExpansionRow')"),'Changing to the latest date kept an open sector');

  assert.equal(await evaluate("document.querySelector('.sectorRankingTable [aria-sort=descending]').innerText.includes('거래대금')"),true);
  const rowCount = await evaluate("document.querySelectorAll('.sectorRankingTable > tbody > tr[data-sector]').length");
  const click = expression => evaluate(`(${expression}).click()`);
  await click("[...document.querySelectorAll('[aria-label=\"수익률 기간\"] button')].find(button=>button.innerText==='1개월')");
  await until(()=>evaluate("document.querySelector('.sectorTableCaption').innerText.includes('1개월')"),"Period did not change");
  await evaluate("(()=>{const input=document.querySelector('.sectorSearch input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'반도체');input.dispatchEvent(new Event('input',{bubbles:true}));})()");
  await until(()=>evaluate(`document.querySelectorAll('.sectorRankingTable > tbody > tr[data-sector]').length>0 && document.querySelectorAll('.sectorRankingTable > tbody > tr[data-sector]').length<${rowCount}`),"Sector search failed");
  await evaluate("[...document.querySelectorAll('.sectorNameButton')].find(button=>button.querySelector('span:nth-child(2)').innerText==='반도체').click()");
  await until(()=>evaluate("Boolean(document.querySelector('.sectorMemberTable'))"),"Selected industry did not expand");
  await evaluate("(()=>{const select=document.querySelectorAll('.sectorFilters select')[1];select.value='KOSDAQ';select.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await until(()=>evaluate("document.querySelectorAll('.sectorMemberTable tbody tr').length>0 && [...document.querySelectorAll('.sectorMemberTable tbody tr')].every(row=>row.children[1].innerText==='KOSDAQ')"),"Board filter failed");
  await evaluate("(()=>{const select=document.querySelectorAll('.sectorFilters select')[1];select.value='';select.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await until(()=>evaluate("[...document.querySelectorAll('.sectorMemberTable tbody tr')].some(row=>row.children[1].innerText==='KOSPI')"),"Board reset failed");
  await evaluate("(()=>{const button=[...document.querySelectorAll('.sectorNameButton')].find(button=>button.querySelector('span:nth-child(2)').innerText==='반도체');if(button.getAttribute('aria-expanded')!=='true')button.click();})()");
  await until(()=>evaluate("document.querySelector('.sectorRankingTable tr.selected .sectorNameButton span:nth-child(2)')?.innerText==='반도체'"),"Sector selection did not update");
  const detailName=await evaluate("document.querySelector('.sectorRankingTable tr.selected .sectorRepresentative').innerText");
  await click("document.querySelector('.sectorRankingTable tr.selected .sectorRepresentative')");
  await until(()=>evaluate("Boolean(document.querySelector('.marketStockPage h1')) && Boolean(document.querySelector('.stockHistoryChart .semiChart')) && Boolean(document.querySelector('.stockInformationPanel table'))"),"Sector stock detail did not load");
  assert.equal(await evaluate("new URL(location.href).searchParams.get('source')"),"sectors");
  await click("document.querySelector('.semiBreadcrumb a')");
  await until(()=>evaluate("Boolean(document.querySelector('.sectorRankingTable')) && document.querySelector('.sectorSearch input')?.value==='반도체'"),"Sector return failed");
  assert.equal(await evaluate("new URL(location.href).searchParams.get('period')"),"month");
  await evaluate("(()=>{const input=document.querySelector('.sectorSearch input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'');input.dispatchEvent(new Event('input',{bubbles:true}));})()");
  await waitRows();
  // A whole-market source query must succeed, and a later failure must retain the table.
  const before=statuses.length;
  await click("document.querySelector('.refreshButton')");
  await until(()=>Promise.resolve(statuses.slice(before).some(item=>item.kind==='sectors'&&item.status===200)),"Original sector refresh did not return HTTP 200");
  await until(()=>evaluate("!document.querySelector('.refreshButton').disabled"),"Sector refresh did not complete");
  for (const width of [1440,900,320]) {
    await send("Emulation.setDeviceMetricsOverride",{width,height:1100,deviceScaleFactor:1,mobile:false});
    assert.equal(await evaluate("document.documentElement.scrollWidth>innerWidth"),false,`Sector page overflows at ${width}px`);
    if (width!==900) {
      await mkdir(join(root,'data/tmp_info_update'),{recursive:true});
      const screenshot=await send('Page.captureScreenshot',{format:'png'});
      await writeFile(join(root,`data/tmp_info_update/sector-${width}.png`),Buffer.from(screenshot.data,'base64'));
    }
  }
  const retained=await evaluate("document.querySelector('.sectorRankingTable tbody').innerText");
  socket.addEventListener('message',event=>{
    const item=JSON.parse(event.data);
    if(item.method==='Fetch.requestPaused') {
      const preflight=item.params.request.method==='OPTIONS';
      void send('Fetch.fulfillRequest',{requestId:item.params.requestId,responseCode:preflight?204:502,responseHeaders:[{name:'Content-Type',value:'application/json'},{name:'Access-Control-Allow-Origin',value:new URL(base).origin},{name:'Access-Control-Allow-Methods',value:'POST, OPTIONS'},{name:'Access-Control-Allow-Headers',value:'Content-Type'}],body:preflight?'':Buffer.from(JSON.stringify({error:'의도한 원본 조회 실패'})).toString('base64')});
    }
  });
  await send('Fetch.enable',{patterns:[{urlPattern:'*/refresh',requestStage:'Request'}]});
  await click("document.querySelector('.refreshButton')");
  await until(()=>evaluate("document.querySelector('.errorNotice')?.innerText.includes('의도한 원본 조회 실패')"),'Failure did not appear');
  assert.equal(await evaluate("document.querySelector('.sectorRankingTable tbody').innerText"),retained);
  assert.deepEqual(exceptions,[]);
  console.log(JSON.stringify({result:'PASS',rowCount,detailName,checks:'calendar history, stored prices and complete inline members, collapse, latest return, period, sort, search, board, stock detail and return, native refresh, failure retention, 1440/900/320 widths'}));
} finally {
  if (send && socket?.readyState === WebSocket.OPEN) await send("Browser.close").catch(()=>{});
  socket?.close();browser.kill();
  assert.ok(resolve(profile).startsWith(resolve(tmpdir())+sep));
  await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});
}
