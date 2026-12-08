const FREE_SIS = "https://freesis.kofia.or.kr";
const DAY_MS = 86_400_000;

function dateTimestamp(value) {
  if (!/^\d{8}$/.test(value ?? "")) return NaN;
  const date = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}`;
  const timestamp = Date.parse(date);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().startsWith(date)
    ? timestamp
    : NaN;
}

export default {
  async fetch(request, _env, context) {
    const url = new URL(request.url);
    if (url.pathname !== "/balances") return new Response(null, { status: 404 });
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });

    const start = url.searchParams.get("start");
    const end = url.searchParams.get("end");
    const length = (dateTimestamp(end) - dateTimestamp(start)) / DAY_MS + 1;
    if (!(length >= 1 && length <= 31)) {
      return Response.json({ error: "Expected a date range of up to 31 days" }, { status: 400 });
    }

    const cacheUrl = new URL("/balances", url);
    cacheUrl.search = new URLSearchParams({ start, end }).toString();
    const cacheKey = new Request(cacheUrl);
    const cached = await caches.default.match(cacheKey);
    if (cached) return cached;

    try {
      const upstream = await fetch(`${FREE_SIS}/meta/getMetaDataList.do`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=UTF-8",
          "User-Agent": "Mozilla/5.0 (compatible; StockPeerSite/1.0)",
          Referer: `${FREE_SIS}/stat/FreeSIS.do?parentDivId=MSIS10000000000000&serviceId=STATSCU0100000070`,
        },
        body: JSON.stringify({ dmSearch: {
          tmpV40: "1000000", tmpV41: "1", tmpV6: "2", tmpV7: "1", tmpV4: "", tmpV11: "", tmpV1: "RD",
          tmpV45: start, tmpV46: end, OBJ_NM: "STATSCU0100000070BO",
        } }),
        signal: AbortSignal.timeout(12_000),
      });
      if (!upstream.ok) throw new Error(`FreeSIS returned HTTP ${upstream.status}`);
      const { ds1 } = await upstream.json();
      if (!Array.isArray(ds1)) throw new Error("FreeSIS returned an invalid response");
      const rows = ds1.filter(row => typeof row?.TMPV1 === "string" && row.TMPV1 >= start && row.TMPV1 <= end)
        .map(({ TMPV1, TMPV2, TMPV3, TMPV4 }) => ({ TMPV1, TMPV2, TMPV3, TMPV4 }));
      const response = Response.json({ ds1: rows }, { headers: { "Cache-Control": "public, max-age=300" } });
      context.waitUntil(caches.default.put(cacheKey, response.clone()));
      return response;
    } catch (error) {
      console.warn("FreeSIS credit request failed", error.name, error.message);
      return Response.json({ error: "FreeSIS margin balances are temporarily unavailable" }, { status: 502 });
    }
  },
};
