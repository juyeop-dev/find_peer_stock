import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {existsSync} from "node:fs";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve,sep} from "node:path";
const base=process.env.STOCK_SITE_BASE_URL??"http://127.0.0.1:4174";
const executable=process.env.BROWSER_PATH??["C:/Program Files/Google/Chrome/Application/chrome.exe","C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe","/usr/bin/chromium","/usr/bin/google-chrome"].find(existsSync);assert.ok(executable);
const profile=await mkdtemp(join(tmpdir(),"mobile-layout-"));
const browser=spawn(executable,["--headless=new","--disable-gpu","--no-first-run","--remote-debugging-port=0",`--user-data-dir=${profile}`,"about:blank"],{windowsHide:true,stdio:"ignore"});
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,message) {const deadline=Date.now()+60000;while(Date.now()<deadline){if(await check())return;await delay(50);}throw new Error(message);}
let socket,send;
try {
  await until(()=>existsSync(join(profile,"DevToolsActivePort")),"Browser unavailable");
  const [port]=(await readFile(join(profile,"DevToolsActivePort"),"utf8")).split(/\r?\n/),targets=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket=new WebSocket(targets.find(value=>value.type==="page").webSocketDebuggerUrl);await new Promise(resolve=>socket.addEventListener("open",resolve,{once:true}));
  let sequence=0;const pending=new Map(),exceptions=[];
  socket.addEventListener("message",event=>{const value=JSON.parse(event.data);if(value.method==="Runtime.exceptionThrown")exceptions.push(value.params.exceptionDetails);const task=pending.get(value.id);if(!task)return;pending.delete(value.id);clearTimeout(task.timer);value.error?task.reject(new Error(value.error.message)):task.resolve(value.result);});
  send=(method,params={})=>new Promise((resolve,reject)=>{const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(new Error(method+" timeout"));},15000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));});
  const evaluate=async expression=>{const result=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw new Error(JSON.stringify(result.exceptionDetails));return result.result.value;};
  await send("Runtime.enable");
  async function viewport(width, height) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width <= 720 });
    await evaluate("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))");
  }
  const visible = selector => evaluate(`!!document.querySelector(${JSON.stringify(selector)})?.offsetWidth`);
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const fits = async label => assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth"), label);
  const firstScreen = async selector => assert.ok(await evaluate(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().top < innerHeight`), selector);

  await viewport(390, 844);
  await send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await send("Page.navigate", { url: base });
  await until(() => visible(".stockTile"), "Home did not load");
  await firstScreen(".stockTile");
  await click(".menuToggle");
  assert.equal(await evaluate('document.querySelectorAll(".mobileMenu[open] .siteNavLinks a").length'), 11);
  await click(".mobileMenu button");
  assert.equal(await visible(".mobileMenu"), false);

  const routes = {
    "/": ".stockTile",
    "/turnover": ".turnoverRows li",
    "/new-highs": ".newHighReportHeading",
    "/rebounds": ".reboundRules",
    "/charts": ".replayPlots canvas",
    "/sector-stocks": ".sectorExplorerMembers tbody tr",
    "/sector-trends": ".sectorExplorerMembers tbody tr",
    "/sectors": ".sectorRankingTable tbody tr",
    "/investor-flows": ".investorSummary",
    "/credit-balance": ".creditSummaryStrip",
    "/calendar-history": ".historySummary"
  };
  for (const [path, selector] of Object.entries(routes)) {
    if (path !== "/") {
      await click(".menuToggle");
      await click(`.mobileMenu a[href$="${path}"]`);
    }
    await until(() => evaluate(`location.pathname.endsWith(${JSON.stringify(path)}) && !document.querySelector("dialog[open]") && !!document.querySelector(${JSON.stringify(selector)})`), path);
    for (const [width, height] of [[320, 640], [360, 800], [430, 932], [720, 900], [390, 844]]) {
      await viewport(width, height);
      await fits(path + " at " + width);
    }
    if (await visible(".dateToggle")) {
      await click(".dateToggle");
      await until(() => visible(".mobileCalendar [aria-label='이전 달'], .mobileCalendar input[type=month]"), path + " calendar");
      await fits(path + " calendar");
      await click(".dateToggle");
    }
    if (path === "/turnover") {
      await firstScreen(selector);
      await click(".turnoverRows summary");
      assert.ok(await visible(".turnoverExtra"));
      await click(".mobileDateBar button:first-of-type");
      await until(() => evaluate('location.search.includes("date=") && !!document.querySelector(".turnoverRows li")'), "previous record");
      await click(".mobileDateBar button:last-child");
      await until(() => visible(".turnoverRows li"), "latest record");
    }
    if (path === "/charts") await firstScreen(selector);
    if (path === "/sector-stocks") {
      await click(".tableToggle");
      assert.ok(await visible(".fullTable"));
      await fits("Full sector table");
    }
  }
  await viewport(1440, 960);
  await until(() => visible(".siteNavLinks") , "Desktop navigation");
  assert.equal(await visible(".menuToggle"), false);
  assert.deepEqual(exceptions, []);
  console.log("Mobile layout checks passed");
} finally {
  if(send&&socket?.readyState===WebSocket.OPEN)await send("Browser.close").catch(()=>{});socket?.close();browser.kill();assert.ok(resolve(profile).startsWith(resolve(tmpdir())+sep));await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});
}
