import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
import { priceArchiveUrl } from './compiled-price-archive.mjs';

const source = await readFile(new URL('../src/dataClient/chartReplay.ts', import.meta.url), 'utf8');
const javascript = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { replayPanels, replayPanelBars, replayLimit, replayDelayed, alignReplayDates, aggregateReplay, hasOHLC, replayAverage, replayRange, replayReturns, validateReplayMarket, validReplayDate } = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`);
const bar = (date, close, extra = {}) => ({ date, close, adjusted_close: close, volume: null, ...extra });
const { initialReplaySettings, restoreReplaySettings, serializeReplaySettings, replayYearStart } = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`);

// Exercise the real archive decoder, live history client and merge checks.
async function compileClient(name, dependencies = {}) {
  let code = await readFile(new URL(`../src/dataClient/${name}.ts`, import.meta.url), 'utf8');
  code = code.replaceAll('import.meta.env.BASE_URL', '"/"').replaceAll('import.meta.env.VITE_LIVE_API_URL', '"/api"')
    .replaceAll('../../../shared/verified-stock-history.mjs', new URL('../../shared/verified-stock-history.mjs', import.meta.url).href);
  for (const [key, url] of Object.entries(dependencies)) code = code.replaceAll(`"./${key}"`, `"${url}"`);
  const result = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
  return 'data:text/javascript;base64,' + Buffer.from(result.outputText).toString('base64');
}
const replayClient = await compileClient('chartReplayClient', {
  stockHistoryClient: await compileClient('stockHistoryClient', {
    liveStockDataClient: await compileClient('liveStockDataClient'), priceArchive: priceArchiveUrl,
  }),
  chartReplay: await compileClient('chartReplay'),
});
const { getReplayMarket, REPLAY_REFRESH_MS } = await import(replayClient);

function mockStock(t, ticker) {
  const data = {
    archive: { ticker, currency: 'USD', source: 'Archive', prices: [['2008-01-02', 9, 9], ['2026-12-14', 10, 10], ['2026-12-15', 11, 11], ['2026-12-16', 12, 12]] },
    live: undefined, closes: undefined, calls: 0, now: Date.now(),
  };
  t.mock.method(Date, 'now', () => data.now);
  globalThis.window = { location: { origin: 'https://juyeop-dev.github.io' }, setTimeout, clearTimeout };
  t.after(() => { delete globalThis.window; });
  t.mock.method(globalThis, 'fetch', async url => {
    data.calls++;
    if (url.includes('stock-history/')) return Response.json(data.archive);
    if (url.includes('stock-daily-closes/')) return Response.json({ [ticker]: data.closes });
    if (url === '/api/refresh' && data.live) return Response.json({ items: [data.live] });
    throw new Error('offline');
  });
  return data;
}

test('stock replay refreshes even with an archive, skips unfinished bars and keeps its last good history offline', async t => {
  const data = mockStock(t, 'AG');
  data.live = { ticker: 'AG', currency: 'USD', source: 'Original', unfinished_session: '2026-12-18',
    history: [bar('2026-12-14', 10), bar('2026-12-15', 11), bar('2026-12-16', 12), bar('2026-12-17', 13), bar('2026-12-18', 999)] };
  const read = () => getReplayMarket('AG', 'Silver');
  const first = await read();
  assert.equal(first.bars[0].date, '2008-01-02');
  assert.equal(first.bars.at(-1).date, '2026-12-17');
  const calls = data.calls;
  await read();
  assert.equal(data.calls, calls);
  data.now += REPLAY_REFRESH_MS;
  data.live = undefined;
  data.closes = { currency: 'USD', closes: [['2026-12-15', 11], ['2026-12-16', 12], ['2026-12-17', 13], ['2026-12-18', 14]] };
  const next = await read();
  assert.equal(next.bars.at(-1).close, 14);
  assert.equal(next.bars.length, 6);
  assert.equal(first.bars.length, 5);
  data.now += REPLAY_REFRESH_MS;
  data.closes = undefined;
  assert.deepEqual((await read()).bars, next.bars);
});

test('replay rejects incompatible recent closes, wrong currencies and aborted requests', async t => {
  const data = mockStock(t, 'TEST');
  data.closes = { currency: 'USD', closes: [['2026-12-15', 55], ['2026-12-18', 70]] };
  data.live = { ticker: 'TEST', currency: 'EUR', source: 'Other', history: [bar('2026-12-16', 12), bar('2026-12-18', 14)] };
  const result = await getReplayMarket('TEST', 'Test');
  assert.equal(result.bars.at(-1).date, '2026-12-16');
  await assert.rejects(getReplayMarket('TEST', 'Test', undefined, AbortSignal.abort()), { name: 'AbortError' });
});

test('a changed adjustment basis keeps the archive available without splicing incompatible prices', async t => {
  const data = mockStock(t, 'SPLIT');
  data.live = { ticker: 'SPLIT', currency: 'USD', source: 'Original',
    history: [bar('2026-12-14', 5), bar('2026-12-15', 5.5), bar('2026-12-16', 6), bar('2026-12-18', 7)] };
  const recent = await getReplayMarket('SPLIT', 'Split');
  assert.deepEqual(recent.bars, data.live.history);
  const past = await getReplayMarket('SPLIT', 'Split', undefined, undefined, '2008-01-01');
  assert.equal(past.bars[0].date, '2008-01-02');
  assert.equal(past.bars.at(-1).close, 12);
});

test('verified final sessions never request new quotes or revive a delisted stock', async t => {
  const data = mockStock(t, 'FSEA');
  const result = await getReplayMarket('FSEA', 'Final');
  assert.equal(result.bars.at(-1).date, '2026-09-30');
  assert.equal(data.calls, 1);
});

test('stock replay defaults to a full one-year return overlay with matching dates and no unrelated gold preset', () => {
  const value = initialReplaySettings('MU', 'Micron', 'NASDAQ', new Date('2024-02-29T16:00:00Z'));
  assert.equal(value.overlay, true);
  assert.equal(value.count, null);
  assert.equal(value.autoPeer, true);
  assert.equal(value.selections[0].start, '2023-03-01');
  assert.equal(value.selections[0].end, '2024-03-01');
  assert.equal(value.selections[1].ticker, '');
  assert.equal(value.selections[1].start, value.selections[0].start);
  assert.equal(initialReplaySettings('MU', '', '', new Date('2024-02-29T00:00:00Z')).selections[0].start, '2023-02-28');
});

test('market replay opens the full KOSPI and gold comparison through the current Seoul date', () => {
  const settings = initialReplaySettings(undefined, undefined, undefined, new Date('2026-11-27T16:00:00Z'));
  assert.equal(settings.overlay, true);
  assert.equal(settings.count, null);
  assert.deepEqual(settings.selections.map(({ ticker, start, end }) => [ticker, start, end]), [
    ['^KS11', '2026-01-01', '2026-11-28'], ['GC=F', '2026-01-01', '2026-11-28'],
  ]);
});

test('default year changes in Seoul, with a fallback through the first shared session', () => {
  const initial = initialReplaySettings(undefined, undefined, undefined, new Date('2026-12-31T15:00:00Z'));
  assert.equal(initial.selections[0].start, '2027-01-01');
  assert.equal(initial.yearToDate, true);
  const first = { bars: [bar('2026-12-30', 100), bar('2027-01-04', 101)] };
  const second = { bars: [bar('2026-12-30', 90), bar('2027-01-05', 91)] };
  assert.equal(replayYearStart('2027-01-01', first, second), '2026-01-01');
  assert.equal(replayYearStart('2027-01-05', first, second), '2026-01-01');
  first.bars.push(bar('2027-01-05', 102));
  assert.equal(replayYearStart('2027-01-05', first, second), '2027-01-01');
  const custom = { ...initial, yearToDate: false };
  assert.equal(restoreReplaySettings(serializeReplaySettings(custom), initial).yearToDate, false);
  assert.equal(initialReplaySettings('NVDA').yearToDate, false);
});

test('latest mode follows Seoul dates across reloads, but leaves historical ranges alone', () => {
  const settings = initialReplaySettings(undefined, undefined, undefined, new Date('2026-12-22T05:00:00Z'));
  const restore = state => restoreReplaySettings(serializeReplaySettings(state, '2026-12-22'), settings, false, '2026-12-24');
  const latest = restore(settings);
  assert.equal(latest.count, null);
  assert.deepEqual(latest.selections.map(s => s.end), ['2026-12-24', '2026-12-24']);
  settings.selections[1].end = '2026-11-30';
  assert.deepEqual(restore(settings).selections.map(s => s.end), ['2026-12-24', '2026-11-30']);
  settings.selections[0].end = '2026-11-29';
  assert.deepEqual(restore(settings).selections, settings.selections);
});

test('bookmarks retain the selected period and position even if saved on the current date', () => {
  const settings = initialReplaySettings('MU', 'Micron', 'NASDAQ', new Date('2026-12-22T05:00:00Z'));
  settings.selections[1] = { ...settings.selections[0], ticker: 'AMD', name: 'AMD' };
  for (const count of [40, null]) {
    const saved = serializeReplaySettings({ ...settings, count }, '2026-12-22');
    const restored = restoreReplaySettings(saved, settings, true, '2026-12-23');
    assert.equal(restored.count, count);
    assert.equal(restored.autoPeer, true);
    assert.equal(restored.selections[1].ticker, 'AMD');
    assert.equal(restored.selections[0].end, count === null ? '2026-12-23' : '2026-12-22');
  }
});

test('market snapshots share a request and revalidate after five minutes', async t => {
  let now = Date.now(), calls = 0;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.cache, 'no-cache');
    calls++;
    return Response.json({ schema_version: 1, refresh_failed: calls === 1 ? ['GC=F'] : [], markets: ['^KS11', 'GC=F'].map(ticker => ({
      ticker, currency: 'USD', source: 'test', bars: [bar('2026-12-21', calls)],
    })) });
  });
  const [index, gold] = await Promise.all([getReplayMarket('^KS11'), getReplayMarket('GC=F')]);
  assert.equal(index.warning, undefined);
  assert.match(gold.warning, /원본 수집 실패/);
  assert.equal(calls, 1);
  now += REPLAY_REFRESH_MS;
  assert.equal((await getReplayMarket('^KS11')).bars[0].close, 2);
  assert.equal((await getReplayMarket('GC=F')).warning, undefined);
});

test('same-date replay shares the return base, skips internal holidays and keeps newer closing bars', () => {
  const kospi = [bar('2026-01-02', 100), bar('2026-01-05', 105), bar('2026-01-06', 110), bar('2026-01-07', 115)];
  const gold = [bar('2026-01-05', 200), bar('2026-01-07', 210), bar('2026-01-08', 220)];
  const [a, b] = alignReplayDates(kospi, gold);
  assert.deepEqual(a, [kospi[1], kospi[3]]);
  assert.deepEqual(b, gold);
  assert.deepEqual(alignReplayDates(gold, kospi), [b, a]);
  assert.deepEqual(alignReplayDates(kospi.slice(0, 1), gold), [[], []]);
  assert.deepEqual(alignReplayDates([], gold), [[], []]);
  assert.deepEqual(alignReplayDates(kospi, gold.slice(0, 1)), [kospi.slice(1), gold.slice(0, 1)]);
  assert.deepEqual([replayReturns(a)[0].value, replayReturns(b)[0].value], [0, 0]);
});

test('legacy gold defaults migrate to peer selection while intentional saved comparisons and new layout preferences survive', () => {
  const fallback = initialReplaySettings('MU', 'Micron');
  const stock = { ticker: 'MU', name: 'Micron', start: '2025-01-01', end: '2026-12-31' };
  const legacy = { version: 1, selections: [stock, { ticker: 'GC=F', name: 'Gold', start: '2024-01-01', end: '2024-12-31' }], overlay: false, count: 25 };
  const restored = restoreReplaySettings(JSON.stringify(legacy), fallback, true);
  assert.equal(restored.selections[1].ticker, '');
  assert.equal(restored.selections[1].start, stock.start);
  assert.equal(restored.overlay, true);
  assert.equal(restored.count, null);
  assert.equal(restored.autoPeer, true);
  const manual = { ...legacy, selections: [stock, { ...stock, ticker: 'AMD', name: 'AMD' }], count: 40 };
  assert.equal(restoreReplaySettings(JSON.stringify(manual), fallback, true).selections[1].ticker, 'AMD');
  assert.equal(restoreReplaySettings(JSON.stringify(manual), fallback, true).autoPeer, false);
  const saved = restoreReplaySettings(JSON.stringify({ ...manual, version: 2 }), fallback, true);
  assert.equal(saved.overlay, false);
  assert.equal(saved.count, 40);
  assert.equal(restoreReplaySettings('{broken', fallback, true), fallback);
  assert.equal(restoreReplaySettings(JSON.stringify({ ...manual, selections: [null, null] }), fallback, true), fallback);
});
const market = bars => ({ ticker: 'TEST', name: 'Test', currency: 'USD', source: 'Test provider', bars });

test('date ranges reject impossible/reversed dates and do not invent holiday observations', () => {
  assert.equal(validReplayDate('2024-02-29'), true);
  for (const value of ['2022-02-29', '2024-02-30', '2024-13-01', '', '2022-1-1']) assert.equal(validReplayDate(value), false);
  const rows = [bar('2022-01-03', 100), bar('2022-01-05', 110), bar('2022-01-06', 120)];
  assert.deepEqual(replayRange(rows, '2022-01-01', '2022-01-05'), rows.slice(0, 2));
  assert.deepEqual(replayRange(rows, '2021-01-01', '2021-12-31'), []);
  assert.throws(() => replayRange(rows, '2022-02-01', '2022-01-01'));
});

test('weekly and monthly replay aggregates contain no high/low/close/volume from hidden future sessions', () => {
  const rows = [bar('2024-01-02', 100, { open: 99, high: 101, low: 98, volume: 10 }), bar('2024-01-03', 110, { open: 100, high: 112, low: 100, volume: 20 }), bar('2024-01-04', 999, { open: 110, high: 1000, low: 1, volume: 9000 })];
  for (const interval of ['week', 'month']) {
    const visible = aggregateReplay(rows.slice(0, 2), interval);
    assert.deepEqual(visible, [bar('2024-01-02', 110, { open: 99, high: 112, low: 98, volume: 30 })]);
    assert.equal(aggregateReplay(rows, interval)[0].high, 1000);
  }
  assert.equal(replayAverage(rows.slice(0, 2), 2)[0].value, 105);
  assert.equal(replayReturns(rows.slice(0, 2)).at(-1).value.toFixed(2), '10.00');
});

test('aggregation handles year/week boundaries, missing volumes and close-only histories without fabricating candles', () => {
  const rows = [bar('2023-12-29', 100), bar('2024-01-02', 101), bar('2024-01-03', 102)];
  assert.deepEqual(aggregateReplay(rows, 'week').map(row => row.date), ['2023-12-29', '2024-01-02']);
  assert.equal(aggregateReplay(rows, 'month')[1].close, 102);
  assert.equal(aggregateReplay(rows, 'month')[1].volume, null);
  assert.equal(hasOHLC(aggregateReplay(rows, 'month')[1]), false);
});

test('returns align by actual session index with independent dates and use adjusted close across splits', () => {
  const a = replayReturns([bar('2022-01-03', 100), bar('2022-01-04', 50, { adjusted_close: 100 }), bar('2022-01-05', 55, { adjusted_close: 110 })]);
  const b = replayReturns([bar('2024-01-02', 200), bar('2024-01-04', 220)]);
  assert.equal(a[1].value, 0);
  assert.equal(a[2].value.toFixed(2), '10.00');
  assert.deepEqual(a.slice(0, 2).map(row => row.session), b.map(row => row.session));
  assert.notEqual(a[1].date, b[1].date);
});

test('untrusted data rejects duplicate dates, invalid prices, OHLC and volumes', () => {
  assert.doesNotThrow(() => validateReplayMarket(market([bar('2024-01-02', 100)])));
  for (const rows of [[bar('2024-02-30', 100)], [bar('2024-01-02', NaN)], [bar('2024-01-02', 100, { adjusted_close: 0 })], [bar('2024-01-02', 100, { volume: -1 })], [bar('2024-01-02', 100, { open: 100, high: 99, low: 98 })], [bar('2024-01-02', 100, { open: 100 })], [bar('2024-01-02', 100), bar('2024-01-02', 110)]]) assert.throws(() => validateReplayMarket(market(rows)));
});

test('retained real data supports the requested KOSPI 2022 and gold 2024 example with source identity', async () => {
  const snapshot = JSON.parse(await readFile(new URL('../public/data/chart-replay/markets.json', import.meta.url), 'utf8'));
  assert.equal(snapshot.schema_version, 1);
  for (const [ticker, year, currency] of [['^KS11', '2022', 'KRW'], ['GC=F', '2024', 'USD']]) {
    const row = snapshot.markets.find(row => row.ticker === ticker);
    validateReplayMarket(row);
    assert.equal(row.currency, currency);
    assert.ok(row.source.includes(ticker));
    const selected = replayRange(row.bars, `${year}-01-01`, `${year}-12-31`);
    assert.ok(selected.length >= 240, `${ticker}: insufficient real history`);
    assert.ok(selected.every(hasOHLC));
    assert.equal(replayReturns(selected)[0].value, 0);
    if (ticker === '^KS11') assert.equal(selected[0].date, '2022-01-03', 'KOSPI must include the first actual 2022 session');
  }
});


test('a close-only refresh never rewrites a dividend-adjusted return, even with complete overlap', async t => {
  const data = mockStock(t, 'DIV');
  data.archive.prices[0][2] = 8;
  const read = () => getReplayMarket('DIV', 'Dividend');
  const first = await read();
  data.now += REPLAY_REFRESH_MS;
  data.closes = { currency: 'USD', closes: [...data.archive.prices.map(([d, c]) => [d, c]), ['2026-12-17', 13]] };
  const next = await read();
  assert.deepEqual(replayReturns(next.bars), replayReturns(first.bars));
  assert.equal(next.basis, 'adjusted');
  assert.match(next.warning, /수정종가/);
  data.now += REPLAY_REFRESH_MS;
  data.closes.closes.shift();
  assert.deepEqual((await read()).bars, first.bars);
  data.now += REPLAY_REFRESH_MS;
  data.archive.prices.push(['2026-12-17', 13, 13]);
  const corrected = await read();
  assert.equal(corrected.bars.at(-1).close, 13);
  assert.equal(corrected.warning, undefined);
});

test('a failed stock refresh keeps the last successful check and retries without waiting for cache expiry', async t => {
  const data = mockStock(t, 'LOST');
  const read = () => getReplayMarket('LOST', 'Offline');
  const first = await read();
  const archive = data.archive;
  data.now += REPLAY_REFRESH_MS;
  data.archive = null;
  const failed = await read();
  assert.equal(failed.checkedAt, first.checkedAt);
  assert.match(failed.warning, /실패/);
  data.archive = archive;
  const recovered = await read();
  assert.equal(recovered.warning, undefined);
  assert.ok(recovered.checkedAt > first.checkedAt);
});

test('local candles and averages include the other market’s holidays but never a hidden session', () => {
  const rows = [21, 22, 23, 24, 25, 28].map((d, i) => bar('2026-09-' + d, 100+i, {
    open: 100, high: 110+i, low: 90-i, volume: 10,
  }));
  const [aligned] = alignReplayDates(rows, [rows[0], rows[1], rows[2], rows[5]]);
  const before = replayPanelBars(rows, aligned, 3, 'week');
  assert.equal(before[0].volume, 30);
  assert.equal(before[0].low, 88);
  const after = replayPanelBars(rows, aligned, 4, 'week');
  assert.deepEqual(after, aggregateReplay(rows, 'week'));
  assert.equal(after[0].close, 104);
  assert.equal(after[0].volume, 50);
  assert.deepEqual(replayPanelBars(rows, aligned, 4, 'month'), aggregateReplay(rows, 'month'));
  assert.deepEqual(replayAverage(replayPanelBars(rows, aligned, 4, 'day'), 3), replayAverage(rows, 3));
  assert.deepEqual(replayPanelBars(rows, aligned, 0, 'week'), []);
  const panels = replayPanels([rows, aligned], [aligned, aligned], 4, 'day', true);
  assert.equal(panels[0].slots[3].date, '2026-09-24');
  assert.equal(panels[1].slots[3], undefined);
  assert.deepEqual(panels[1].gaps, [{ time: '2026-09-24' }, { time: '2026-09-25' }]);
  assert.equal(panels[0].slots[5].date, panels[1].slots[5].date);
});

test('latest ranges with different starts reach both endpoints, historical comparisons stop together', () => {
  const ranges = [Array(240), Array(143)];
  assert.equal(replayLimit(ranges, false, true), 240);
  assert.equal(replayLimit(ranges, false, false), 143);
  assert.equal(replayLimit(ranges, true, false), 240);
});

test('delay indicator allows weekends and does not treat a retired stock as overdue', () => {
  assert.equal(replayDelayed('2026-12-18', '2026-12-21', false), false);
  assert.equal(replayDelayed('2026-12-18', '2026-12-23', false), true);
  assert.equal(replayDelayed('2026-12-18', '2026-12-23', true), false);
});
