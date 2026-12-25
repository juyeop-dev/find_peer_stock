import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir, readFile, readdir, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {gunzipSync, gzipSync} from "node:zlib";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
async function packed(path, value) {
  const bytes = gzipSync(JSON.stringify(value), {level: 9});
  assert.deepEqual(JSON.parse(gunzipSync(bytes)), value);
  await writeFile(path, bytes);
  return hash(bytes);
}

// Keep the original files available to clients already open during deployment.
export async function splitSnapshots(data) {
  const versions = new Map();
  for (const kind of ["new-highs", "turnover"]) {
    const directory = join(data, kind);
    const source = await readFile(join(directory, "index.json")).catch(missing);
    if (!source) continue;
    const index = JSON.parse(source);
    const recordedMarkets = [...new Set(index.reports.map(row => row.market))];
    let reports = 0, closures = 0;
    for (const {id} of index.markets) {
      assert.match(id, /^[a-z0-9-]+$/);
      const part = {...index, recordedMarkets,
        reports: index.reports.filter(row => row.market === id),
        closures: (index.closures ?? []).filter(row => row.market === id)};
      reports += part.reports.length;
      closures += part.closures.length;
      const files = versions.get(id) ?? {};
      versions.set(id, files);
      files[`${kind}/${id}.json.gz`] = await packed(join(directory, id+".json.gz"), part);
      const history = join(directory, "history", id);
      for (const name of (await readdir(history).catch(missing) ?? []).sort()) {
        if (/^\d{4}\.json\.gz$/.test(name)) {
          files[`${kind}/history/${id}/${name}`] = hash(await readFile(join(history, name)));
        }
      }
    }
    assert.equal(reports, index.reports.length);
    assert.equal(closures, index.closures?.length ?? 0);
  }
  if (versions.size) await mkdir(join(data, "versions"), {recursive: true});
  for (const [market, files] of versions) {
    await writeFile(join(data, "versions", market+".json"), JSON.stringify(files));
  }

  const directory = join(data, "investors");
  const source = await readFile(join(directory, "index.json")).catch(missing);
  if (!source) return;
  const {history, ...metadata} = JSON.parse(source);
  const years = {}, sessions = [];
  for (const row of history) {
    const year = row.date.slice(0,4);
    assert.match(year, /^\d{4}$/);
    (years[year] ??= []).push(row);
    sessions.push([row.date, row.fetched_at, row.markets.length]);
  }
  assert.deepEqual(Object.values(years).flat(), history);
  const files = {};
  for (const [year, rows] of Object.entries(years)) {
    files[year] = await packed(join(directory, year+".json.gz"), rows);
  }
  await packed(join(directory, "calendar.json.gz"), {...metadata, sessions, files});
}

function missing(error) {
  if (error.code !== "ENOENT") throw error;
}
