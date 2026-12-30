import assert from "node:assert/strict";
import test from "node:test";
import { handle } from "../src/worker.js";

function request(stocks, fetcher) {
  return handle(new Request("https://api.example/refresh", { method: "POST",
    headers: {"Content-Type": "application/json"}, body: JSON.stringify({kind:"market-caps", stocks}) }), {}, fetcher);
}
test("market caps match exchange symbols independent of scanner order and currency", async () => {
  const examples = [
    ["000660.KS","KOSPI","KRX:000660","KRW"], ["BRK-B","NYSE","NYSE:BRK.B","USD"],
    ["7203.T","TSE","TSE:7203","JPY"], ["2330.TW","TWSE","TWSE:2330","TWD"],
    ["1259.TWO","TPEX","TPEX:1259","TWD"], ["600036.SS","SSE","SSE:600036","CNY"],
    ["000001.SZ","SZSE","SZSE:000001","CNY"], ["LSE:SHEL","LSE","LSE:SHEL","GBP"],
    ["XETRA:SAP","XETRA","XETR:SAP","EUR"], ["SIX:NESN","SIX","SIX:NESN","CHF"],
  ];
  const stocks = examples.map(([ticker, exchange]) => ({ticker,exchange}));
  const response = await request(stocks, async (url, init) => {
    const names = JSON.parse(init.body).symbols.tickers;
    const global = url.includes("/global/");
    const data = examples.flatMap(([, , s, unit],i) => names.includes(s)
      ? [{s, d: global ? [i+1, "USD"] : [i+100, unit]}] : []);
    return Response.json({data:data.reverse()});
  });
  const {items} = await response.json();
  assert.equal(items.length, examples.length);
  for (const [i,item] of items.entries()) {
    assert.equal(item.ticker, examples[i][0]);
    assert.equal(item.market_cap_currency, examples[i][3]);
    assert.equal(item.market_cap_usd, i+1);
    assert.equal(item.market_cap, i+(i===1?1:100));
  }
});
test("regional failures preserve USD caps and never borrow a different listing", async () => {
  const stocks = ["000660.KS","005930.KS","005030.KS"].map(ticker=>({ticker,exchange:"KOSPI"}));
  const response = await request(stocks, async url => {
    if (url.includes("/korea/")) throw new Error("offline");
    return Response.json({data:[{s:"KRX:005930",d:[0,"USD"]},{s:"KRX:000660",d:[500,"USD"]},
      {s:"KRX:005030",d:[400,"USD"]},{s:"TSE:005930",d:[600,"USD"]}]});
  });
  const result = await response.json();
  assert.deepEqual(result.items,[{...stocks[0], market_cap:500, market_cap_currency:"USD", market_cap_usd:500}]);
});
test("reject oversized batches and malformed symbols before fetching", async () => {
  for (const list of [[], Array(151).fill({ticker:"AAPL", exchange:"NASDAQ"}), [{ticker:"bad?",exchange:"TSE"}]]) {
    assert.equal((await request(list, () => assert.fail())).status,400);
  }
});
test("a temporary scanner failure retries only that region", async () => {
  const calls = [];
  const response = await request([{ticker:"7203.T",exchange:"TSE"}], async url => {
    const region = new URL(url).pathname.split("/")[1];
    calls.push(region);
    if (region === "japan" && calls.filter(r => r === region).length === 1) throw new Error("offline");
    return Response.json({data:[{s:"TSE:7203",d:region === "japan" ? [15000,"JPY"] : [100,"USD"]}]});
  });
  const result = await response.json();
  assert.deepEqual(calls.sort(), ["global","japan","japan"]);
  assert.deepEqual(result.failed, []);
  assert.equal(result.items[0].market_cap, 15000);
  assert.equal(result.items[0].market_cap_usd, 100);
});
test("missing values and failed markets stay distinct", async () => {
  const france = {ticker:"EURONEXT:AMUN",exchange:"EURONEXT"};
  const uk = {ticker:"LSE:SHEL",exchange:"LSE"};
  const fetcher = async url => {
    if (url.includes("/france/")) throw new Error("offline");
    return Response.json({data:[{s:"LSE:SHEL",d:[null,"GBP"]}]});
  };
  const response = await request([france,uk], fetcher);
  const result = await response.json();
  assert.deepEqual(result.failed,[france]);
  assert.deepEqual(result.items,[]);
  assert.equal((await request([france],fetcher)).status,502);
});
