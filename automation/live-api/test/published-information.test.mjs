import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { includeArchive, publishedInformation } from "../src/published-information.js";

const row = {type:"annual",period_end:"1998-12-31",currency:"KRW",eps:-1,source:"issuer",net_income:-7};
const stored = {ticker:"000660.KS",warnings:[],financials:[row,{...row,type:"quarterly"}],
  historical_1998_coverage:{start:"1998-01-01",end:"1998-12-31"}};

test("a live refresh keeps older periods, same currency EPS and both period types", () => {
  const live = {financials:[{...row,eps:null,net_income:0}]};
  const result = includeArchive(live, stored);
  assert.equal(result.financials.length, 2);
  assert.equal(result.financials[0].net_income, 0);
  assert.equal(result.financials[0].eps, -1);
  assert.equal(result.historical_1998_coverage.periods, 2);
  const currencies = includeArchive({financials:[{...row,currency:"USD",eps:null}]},stored).financials;
  assert.equal(currencies.length,3);
  assert.equal(currencies.find(r => r.currency === "USD").eps,null);
});

test("published gzip is usable if live sources fail", async () => {
  const result = await publishedInformation({ticker:stored.ticker}, async url => {
    if (url.endsWith("/stock-information/000660.KS.json.gz")) return new Response(gzipSync(JSON.stringify(stored)));
    throw new Error("unavailable");
  });
  assert.deepEqual(result.financials, stored.financials);
  assert.equal(result.warnings.length, 1);
});
