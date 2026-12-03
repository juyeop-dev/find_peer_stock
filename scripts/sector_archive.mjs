import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { packSectorDay } from "../shared/sector-day.mjs";
import { priceSectorMembers, sectorReturnPeriods } from "../shared/sector-returns.mjs";

export function validSectorDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
export async function saveSectorFile(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path + ".tmp", value);
  await rename(path + ".tmp", path);
}
export function sectorListingSnapshot(snapshot) {
  return { ...snapshot, stocks: snapshot.stocks.map(({ returns, change_pct, ...stock }) => stock) };
}

export async function publishSectorReturns(snapshot, historyDirectory, output) {
  const { stocks, date, fetched_at } = sectorListingSnapshot(snapshot);
  const returns = {};
  for (const stock of stocks) {
    if (stock.date !== date || !/^[0-9A-Z]{6}\.(KS|KQ)$/.test(stock.ticker)) continue;
    const path = join(historyDirectory, `${stock.ticker}.json.gz`);
    const bytes = await readFile(path).catch(error => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!bytes) continue;
    const value = JSON.parse(gunzipSync(bytes));
    const history = value.prices.map(([date, close, adjusted_close]) => ({date, close, adjusted_close}));
    const [priced] = priceSectorMembers(snapshot, [stock], [{...value, history}]);
    const row = sectorReturnPeriods.map(period => priced.returns[period]);
    if (row.some(value => value !== null)) returns[stock.ticker] = row;
  }
  const bytes = gzipSync(JSON.stringify({ date, fetched_at, returns }) + "\n", { level: 9 });
  await saveSectorFile(join(output, "returns.json.gz"), bytes);
  return Object.keys(returns).length;
}

export function compactSector(snapshot) {
  const { stocks, ...metadata } = snapshot;
  const stock_fields = [], stock_rows = [], shapes = new Map();
  for (const stock of stocks) {
    const fields = Object.keys(stock);
    const key = JSON.stringify(fields);
    if (!shapes.has(key)) {
      shapes.set(key, stock_fields.length);
      stock_fields.push(fields);
    }
    stock_rows.push([shapes.get(key), ...fields.map(field => stock[field])]);
  }
  return { ...metadata, encoding: "sector-columns-v1", stock_fields, stock_rows };
}
export function archiveMetadata(snapshot) {
  if (snapshot?.schema_version !== 1 || snapshot.market !== "korea" || snapshot.currency !== "KRW" || !validSectorDate(snapshot.date)
    || !Number.isFinite(Date.parse(snapshot.fetched_at)) || !Array.isArray(snapshot.stocks) || !snapshot.stocks.length) throw new Error("Invalid sector snapshot");
  const stocks = snapshot.stocks.filter(stock => stock.date === snapshot.date);
  if (!stocks.length) throw new Error("Sector snapshot has no stocks for its trading date");
  return { date: snapshot.date, fetched_at: snapshot.fetched_at, count: stocks.length, industries: new Set(stocks.map(stock => `${stock.sector}\t${stock.industry}`)).size };
}
export async function archiveSectorSnapshot(directory, snapshot) {
  const metadata = archiveMetadata(snapshot);
  const path = join(directory, "daily", metadata.date + ".json.gz");
  let existing;
  try { existing = JSON.parse(gunzipSync(await readFile(path))); } catch (error) { if (error.code !== "ENOENT") throw error; }
  if (existing && Date.parse(existing.fetched_at) >= Date.parse(metadata.fetched_at)) return false;
  await saveSectorFile(path, gzipSync(JSON.stringify(snapshot) + "\n"));
  return true;
}
export async function publishSectorArchive(directory, output) {
  const current = JSON.parse(await readFile(join(directory, "index.json"), "utf8"));
  archiveMetadata(current);
  const archive = join(directory, "daily");
  const dailyName = /^\d{4}-\d{2}-\d{2}\.json\.gz$/;
  const currentName = current.date + ".json.gz";
  const names = [...new Set([...await readdir(archive), currentName])].filter(name => dailyName.test(name)).sort();
  const records = [], profiles = [], ids = new Map(), keys = new Set();
  const fingerprint = createHash("sha256");
  function profileId(profile) {
    const bytes = JSON.stringify(profile);
    if (!ids.has(bytes)) {
      ids.set(bytes, profiles.length);
      profiles.push(profile);
      fingerprint.update(bytes + "\n");
    }
    return ids.get(bytes);
  }

  for (const name of names) {
    const snapshot = name === currentName ? current : JSON.parse(gunzipSync(await readFile(join(archive, name))));
    if (name !== snapshot.date + ".json.gz") throw new Error("Sector archive date mismatch");
    records.push(archiveMetadata(snapshot));
    const day = packSectorDay(sectorListingSnapshot(snapshot), profileId);
    const key = fingerprint.copy().digest("hex");
    keys.add(key);
    await saveSectorFile(join(output, "daily", name), gzipSync(JSON.stringify({ ...day, key, current: name === currentName }), { level: 6 }));
  }
  await saveSectorFile(join(output, "profiles.json.gz"), gzipSync(JSON.stringify({ encoding: "sector-profiles-v1", keys: [...keys], profiles }), { level: 9 }));
  const calendar = { schema_version: 1, market: "korea", latest_date: current.date, records };
  const text = JSON.stringify(calendar) + "\n";
  await saveSectorFile(join(directory, "calendar.json"), text);
  await saveSectorFile(join(output, "calendar.json"), text);
  await saveSectorFile(join(output, "index.json"), JSON.stringify(sectorListingSnapshot(current)) + "\n");

  const kept = new Set(names);
  for (const folder of ["daily", "weekly"]) {
    const subfolder = join(output, folder);
    const entries = await readdir(subfolder, { withFileTypes: true }).catch(error => { if (error.code === "ENOENT") return []; throw error; });
    for (const entry of entries) {
      if (entry.isFile() && /^\d{4}-\d{2}-\d{2}\.json(?:\.gz)?$/.test(entry.name) && (folder !== "daily" || !kept.has(entry.name))) {
        await unlink(join(subfolder, entry.name));
      }
    }
  }
  return calendar;
}
