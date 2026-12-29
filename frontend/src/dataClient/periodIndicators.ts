import type { StockHistory } from "./stockHistoryClient";
import type { StockStatement } from "./stockInformationClient";

export type Period = StockStatement["type"];

export function margin(profit: number | null | undefined, revenue: number | null | undefined) {
  return profit != null && revenue != null && revenue > 0 ? profit / revenue * 100 : null;
}

// Calendar periods are independent of the issuer's fiscal year. Keep the
// actual last observation and never carry a close over an empty period.
export function periodIndicators(points: StockHistory["history"], type: Period) {
  const count = type === "annual" ? 1 : type === "quarterly" ? 4 : 2;
  const groups = new Map<number, number>();
  points.forEach(({ date, close }, index) => {
    if (date >= "1998-01-01" && Number.isFinite(close) && close > 0) {
      const year = Number(date.slice(0, 4));
      const part = Math.floor((Number(date.slice(5, 7)) - 1) * count / 12);
      groups.set(year * count + part, index);
    }
  });
  return Array.from(groups, ([key, index]) => {
    const {date, close} = points[index];
    const previous = groups.get(key - 1);
    const since = Date.parse(date) - 364 * 86400000;
    let high = close, low = close, start = index;
    while (start > 0 && Date.parse(points[start - 1].date) > since) {
      const value = points[--start].close;
      if (Number.isFinite(value) && value > 0) {
        high = Math.max(high, value);
        low = Math.min(low, value);
      }
    }
    const label = type === "annual" ? "" : type === "quarterly" ? ` ${key % 4 + 1}분기` : key % 2 ? " 하반기" : " 상반기";
    return {date, label: date.slice(0, 4) + label, close, high, low,
      partial: start === 0, change: previous == null ? null : (close / points[previous].close - 1) * 100};
  }).reverse();
}
