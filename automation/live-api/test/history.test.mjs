import test from "node:test";
import assert from "node:assert/strict";
import { decodeFrames, history, tradingViewHistory } from "../src/history.js";

const frame = (m, p) => { const body = JSON.stringify({ m, p }); return `~m~${body.length}~m~${body}`; };
const yahoo = symbol => ({ chart: { result: [{ meta: { symbol, instrumentType: "EQUITY", currency: "USD", exchangeTimezoneName: "America/New_York", regularMarketPrice: 120,
  regularMarketTime: 1792177200, firstTradeDate: 345479400 }, timestamp: [1758211200, 1792177200], indicators: { quote: [{ close: [100, 120], volume: [10, 20] }] } }] } });

test("history requests the exact Yahoo listing from at least January 2012", async () => {
  const urls = [];
  const result = await history({ ticker: "AAPL" }, async url => { urls.push(url); return Response.json(yahoo("AAPL")); });
  assert.equal(result.ticker, "AAPL");
  assert.equal(result.history.length, 2);
  assert.ok(result.history[0].date < "2025-10-01");
  assert.ok(Number(new URL(urls[0]).searchParams.get("period1")) <= Date.parse("2012-01-01T00:00:00Z") / 1000);
  assert.equal(result.currency, "USD");
});

test("Yahoo daily history excludes a live KRX bar and accepts the reported regular close", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-13T04:31:28Z") });
  const seconds = value => Date.parse(value) / 1000;
  const end = seconds("2026-11-13T06:30:00Z");
  const payload = yahoo("005930.KS");
  const result = payload.chart.result[0];
  result.meta.exchangeTimezoneName = "Asia/Seoul";
  result.meta.currency = "KRW";
  result.meta.currentTradingPeriod = { regular: { end } };
  result.meta.regularMarketTime = seconds("2026-11-13T04:31:00Z");
  result.timestamp = ["2026-11-11T00:00:00Z", "2026-11-12T00:00:00Z", "2026-11-13T00:00:00Z"].map(seconds);
  result.indicators.quote[0].close = [206000, 208000, 206250];
  const stock = { ticker: "005930.KS" };
  const fetcher = async () => Response.json(payload);
  const intraday = await history(stock, fetcher);
  assert.equal(intraday.unfinished_session, "2026-11-13");
  assert.equal(intraday.history.at(-1).date, "2026-11-12");

  t.mock.timers.setTime(new Date("2026-11-13T06:45:00Z").getTime());
  result.meta.regularMarketTime = end;
  result.indicators.quote[0].close[2] = 206000;
  const confirmed = await history(stock, fetcher);
  assert.equal(confirmed.unfinished_session, undefined);
  assert.equal(confirmed.history.at(-1).close, 206000);
});

class FakeChart extends EventTarget {
  constructor(wrong = false, cboe = false) { super(); this.wrong = wrong; this.cboe = cboe; }
  accept() {}
  close() {}
  send(raw) {
    const { m, p } = JSON.parse(decodeFrames(raw)[0]);
    if (m !== "create_series") return;
    queueMicrotask(() => {
      const session = p[0];
      const info = this.cboe ? {pro_name:"NYSE:EP/PC",name:"EP/PC",full_name:"BATS:EP/PC",source_id:"BATS",type:"stock",currency_code:"USD",timezone:"America/New_York"} : { pro_name: this.wrong ? "EURONEXT:OTHER" : "EURONEXT:MC", source_id: "EURONEXT", type: "stock", currency_code: "EUR", timezone: "Europe/Paris" };
      const data = frame("symbol_resolved", [session, "symbol_1", info]) + frame("timescale_update", [session, { s1: { s: [
        { v: [1758211200, 90, 110, 80, 100, 1] }, { v: [1792177200, 100, 130, 90, 120, 2] },
      ] } }]) + frame("series_completed", [session, "s1"]);
      this.dispatchEvent(new MessageEvent("message", { data }));
    });
  }
}
test("European histories use the same TradingView symbol and reject a substituted listing", async () => {
  const result = await tradingViewHistory({ ticker: "EURONEXT:MC" }, async () => ({ webSocket: new FakeChart() }));
  assert.equal(result.currency, "EUR");
  assert.equal(result.history.length, 2);
  await assert.rejects(() => tradingViewHistory({ ticker: "EURONEXT:MC" }, async () => ({ webSocket: new FakeChart(true) })), /일치/);
});
test("TradingView framing handles non-ASCII descriptions without corrupting the next message", () => {
  const values = decodeFrames(frame("one", ["고영 ® 😀"]) + frame("two", []));
  assert.equal(JSON.parse(values[0]).p[0], "고영 ® 😀");
  assert.equal(JSON.parse(values[1]).m, "two");
  assert.throws(() => decodeFrames("~m~100~m~short"));
});
test("same US security on the documented Cboe feed is labelled instead of presented as primary-exchange data", async () => {
  const result = await tradingViewHistory({ticker:"EP/PC",exchange:"NYSE"}, async () => ({webSocket:new FakeChart(false,true)}));
  assert.match(result.source,/Cboe One/);
  assert.equal(result.currency,"USD");
});
