const DAY = 86400000;
const MIN_DAY = Date.parse("0001-01-01T00:00:00Z") / DAY;
const MAX_DAY = Date.parse("9999-12-31T00:00:00Z") / DAY;

function restoreSeries(series: unknown, size: number): number[] {
  if (!Array.isArray(series) || series.length !== 2) throw new Error("가격 열 형식 오류");
  const [scale, values] = series;
  if (!Number.isSafeInteger(scale) || scale < 0 || !Array.isArray(values) || values.length !== size) throw new Error("가격 열 길이 오류");
  if (!scale) return values;
  let total = 0;
  return values.map(delta => {
    if (!Number.isSafeInteger(delta) || !Number.isSafeInteger(total += delta)) throw new Error("가격 차이 오류");
    return total / scale;
  });
}

function restoreColumns(value: unknown) {
  const {days, close, positions, adjusted} = value as Record<string, unknown>;
  if (!Array.isArray(days) || !Array.isArray(positions)) throw new Error("일봉 열 형식 오류");
  const closes = restoreSeries(close, days.length);
  const changes = restoreSeries(adjusted, positions.length);
  const rows = days.map((day, i) => [day, closes[i]]);
  positions.forEach((pos, i) => {
    if (!Number.isSafeInteger(pos) || pos < 0 || pos >= days.length || (i && pos <= positions[i - 1])) throw new Error("수정주가 위치 오류");
    rows[pos].push(changes[i]);
  });
  return rows;
}

/** Restore stored observations exactly; gaps remain gaps, never interpolated. */
export function expandPriceArchive(value: unknown): unknown {
  const root = value as Record<string, unknown> | null;
  if (!root || typeof root !== "object" || root.encoding === undefined) return value;
  const v2 = root.encoding === "stock-history-delta-v2";
  if (!v2 && root.encoding !== "stock-history-delta-v1") throw new Error("지원하지 않는 가격 기록 형식입니다.");
  const curve = (input: unknown): Record<string, unknown> => {
    if (!input || typeof input !== "object") throw new Error("가격 기록 형식이 올바르지 않습니다.");
    const {price_start, prices: packed, prior_snapshots, ...metadata} = input as Record<string, unknown>;
    const prices = v2 && !Array.isArray(packed) ? restoreColumns(packed) : packed;
    if (!Array.isArray(prices)) throw new Error("가격 기록이 올바르지 않습니다.");
    let day = 0;
    if (prices.length) {
      if (typeof price_start !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(price_start)) throw new Error("가격 기록의 시작일이 올바르지 않습니다.");
      day = Date.parse(`${price_start}T00:00:00Z`) / DAY;
      if (!Number.isSafeInteger(day) || day < MIN_DAY || day > MAX_DAY || new Date(day * DAY).toISOString().slice(0, 10) !== price_start) throw new Error("가격 기록의 시작일이 올바르지 않습니다.");
    } else if (price_start !== null) throw new Error("빈 가격 기록의 시작일이 올바르지 않습니다.");
    const restored = prices.map((row: unknown, index: number) => {
      if (!Array.isArray(row) || ![2, 3].includes(row.length) || !Number.isSafeInteger(row[0]) || (index === 0 ? row[0] !== 0 : row[0] <= 0)) throw new Error("가격 기록의 날짜 간격이 올바르지 않습니다.");
      day += row[0];
      if (!Number.isSafeInteger(day) || day < MIN_DAY || day > MAX_DAY) throw new Error("가격 기록의 날짜가 올바르지 않습니다.");
      const close = row[1], adjusted = row.length === 3 ? row[2] : close;
      if (typeof close !== "number" || typeof adjusted !== "number" || !Number.isFinite(close) || !Number.isFinite(adjusted) || close <= 0 || adjusted <= 0) throw new Error("가격 기록의 값이 올바르지 않습니다.");
      return [new Date(day * DAY).toISOString().slice(0, 10), close, adjusted];
    });
    if (prior_snapshots !== undefined && !Array.isArray(prior_snapshots)) throw new Error("보존 가격 기록이 올바르지 않습니다.");
    return {...metadata, prices: restored, ...(prior_snapshots === undefined ? {} : {prior_snapshots: prior_snapshots.map(curve)})};
  };
  const {encoding, ...body} = root;
  return curve(body);
}
