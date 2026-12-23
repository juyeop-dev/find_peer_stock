import { useEffect, useRef } from "react";
import { CandlestickSeries, ColorType, createChart, HistogramSeries, LineSeries, PriceScaleMode } from "lightweight-charts";
import type { IChartApi, LogicalRange, Time, UTCTimestamp } from "lightweight-charts";
import { replayPanels, hasOHLC, replayAverage, replayReturns } from "../dataClient/chartReplay";
import type { ReplayBar, ReplayInterval, ReplayMarket } from "../dataClient/chartReplay";

interface Props {
  markets: (ReplayMarket | undefined)[]; ranges: ReplayBar[][]; native: ReplayBar[][]; count: number;
  overlay: boolean; calendarAligned: boolean; kind: "line" | "candles"; interval: ReplayInterval;
  average: boolean; volume: boolean; logarithmic: boolean; fit: number;
}
const COLORS = ["#137d87", "#bd8526"];
const kospiPoints = new Intl.NumberFormat("ko-KR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// The overlay uses a synthetic time axis solely to align session numbers.
// Tooltips and tick labels expose the session count, never a synthetic date.
const sessionTime = (session: number) => (946684800 + session * 86400) as UTCTimestamp;

export function ReplayCharts(props: Props) {
  const hosts = useRef<(HTMLDivElement | null)[]>([]), charts = useRef<IChartApi[]>([]);
  const hoverLabel = useRef<HTMLSpanElement>(null);
  const update = useRef<(value: Props) => void>(() => {}), current = useRef(props);
  current.current = props;
  const { overlay, calendarAligned, kind, interval, average, volume, logarithmic } = props;
  const elapsedAxis = overlay && !calendarAligned;
  const kospiIndex = overlay ? props.markets.findIndex(market => market?.ticker === "^KS11") : -1;
  useEffect(() => {
    const instances: IChartApi[] = [];
    const renderers: ((p: Props) => void)[] = [];
    let panels: ReturnType<typeof replayPanels> = [];
    const crosshairTargets: ((index: number | null) => void)[] = [];
    for (let panel = 0; panel < (overlay ? 1 : 2); panel++) {
      const host = hosts.current[panel];
      if (!host) continue;
      const chart = createChart(host, {
        autoSize: true, height: 330,
        layout: { background: { type: ColorType.Solid, color: "#ffffff" }, textColor: "#586b7b", fontFamily: "system-ui, sans-serif", attributionLogo: true },
        grid: { vertLines: { color: "#edf2f5" }, horzLines: { color: "#edf2f5" } },
        rightPriceScale: { mode: overlay ? PriceScaleMode.Normal : logarithmic ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal, scaleMargins: { top: .13, bottom: volume && !overlay ? .24 : .1 } },
        timeScale: { borderColor: "#dce5e9", ...(elapsedAxis ? { tickMarkFormatter: (time: Time) => `${Math.round((Number(time) - 946684800) / 86400) + 1}봉` } : {}) },
        localization: elapsedAxis
          ? { timeFormatter: (time: Time) => `경과 ${Math.round((Number(time) - 946684800) / 86400) + 1}봉` }
          : { dateFormat: "yyyy-MM-dd" },
        crosshair: { horzLine: { labelVisible: kospiIndex < 0 } },
      });
      instances.push(chart);
      const indexes = overlay ? [0, 1] : [panel];
      for (const index of indexes) {
        const candle = !overlay && kind === "candles";
        const line = candle ? undefined : chart.addSeries(LineSeries, { color: COLORS[index], lineWidth: 2, ...(overlay ? { priceFormat: { type: "custom", minMove: .01, formatter: (value: number) => `${value.toFixed(2)}%` } } : {}) });
        const candles = candle ? chart.addSeries(CandlestickSeries, { upColor: "#d45656", downColor: "#4387b5", wickUpColor: "#d45656", wickDownColor: "#4387b5", borderVisible: false }) : undefined;
        const ma = average && !overlay ? chart.addSeries(LineSeries, { color: "#9862c6", lineWidth: 1, priceLineVisible: false, lastValueVisible: false }) : undefined;
        const histogram = volume && !overlay ? chart.addSeries(HistogramSeries, { priceFormat: { type: "volume" }, priceScaleId: "volume", priceLineVisible: false, lastValueVisible: false }) : undefined;
        if (histogram) histogram.priceScale().applyOptions({ scaleMargins: { top: .83, bottom: 0 }, visible: false });
        // The shared axis measures returns. Anchor the KOSPI label to that line,
        // but read the actual close from the revealed session, never the cursor Y.
        if (index === kospiIndex && line) {
          chart.subscribeCrosshairMove(({ point, logical, seriesData }) => {
            const label = hoverLabel.current;
            if (!label) return;
            label.hidden = true;
            const { ranges, count } = current.current;
            const sample = seriesData.get(line);
            if (!point || logical === undefined || logical >= count || !sample || !("value" in sample)) return;
            const bar = ranges[index]?.[logical];
            const y = line.priceToCoordinate(sample.value);
            if (!bar || y === null) return;
            label.textContent = `코스피 ${kospiPoints.format(bar.close)} pt`;
            label.style.top = `${y}px`;
            label.style.backgroundColor = COLORS[index];
            label.hidden = false;
          });
        }
        const gaps = !overlay && calendarAligned ? chart.addSeries(LineSeries, { visible: true, lastValueVisible: false, priceLineVisible: false }) : undefined;
        renderers.push(p => {
          const visible = p.ranges[index]?.slice(0, p.count) ?? [];
          const bars = panels[index]?.bars ?? [];
          gaps?.setData(panels[index].gaps);
          if (line) line.setData(overlay ? replayReturns(visible).map(point => ({ time: elapsedAxis ? sessionTime(point.session - 1) : point.date, value: point.value })) : bars.map(bar => ({ time: bar.date, value: bar.close })));
          if (candles) candles.setData(bars.filter(hasOHLC).map(bar => ({ time: bar.date, open: bar.open!, high: bar.high!, low: bar.low!, close: bar.close })));
          if (ma) ma.setData(replayAverage(bars, 20).map(point => ({ time: point.date, value: point.value })));
          if (histogram) histogram.setData(bars.filter(bar => bar.volume !== null).map(bar => ({ time: bar.date, value: bar.volume!, color: bar.close >= (bar.open ?? bar.close) ? "#d456564d" : "#4387b54d" })));
        });
        if (!overlay) crosshairTargets.push(logical => {
          const bar = logical === null ? undefined : panels[index]?.slots[logical];
          if (bar) chart.setCrosshairPosition(bar.close, bar.date, (line ?? candles)!);
          else chart.clearCrosshairPosition();
        });
      }
    }
    charts.current = instances;
    let synchronizing = false;
    if (!overlay && instances.length === 2) instances.forEach((chart, index) => {
      chart.timeScale().subscribeVisibleLogicalRangeChange((range: LogicalRange | null) => {
        if (!range || synchronizing) return;
        // Elapsed-time panels can finish months apart. Let each retain its
        // own latest viewport after the shorter series has ended.
        if (!calendarAligned && panels[0]?.slots.length !== panels[1]?.slots.length
            && current.current.ranges.some(rows => rows.length < current.current.count)) return;
        synchronizing = true;
        try { instances[1 - index].timeScale().setVisibleLogicalRange(range); } finally { synchronizing = false; }
      });
      chart.subscribeCrosshairMove(param => {
        if (synchronizing) return;
        synchronizing = true;
        try { crosshairTargets[1 - index]?.(param.point && param.logical !== undefined ? Math.round(Number(param.logical)) : null); } finally { synchronizing = false; }
      });
    });
    let previous: Props | undefined;
    update.current = value => {
      if (value === previous) return;
      if (hoverLabel.current) hoverLabel.current.hidden = true;
      const reset = !previous?.count || previous.fit !== value.fit ||
        value.ranges.some((bars, i) => bars[0]?.date !== previous?.ranges[i][0]?.date);
      const seek = previous?.ranges === value.ranges && previous.count !== value.count;
      // Both panels use one logical scale. Capture it before setData moves the
      // right edge, including fractional offsets from a wheel zoom or drag.
      const scale = instances[0]?.timeScale();
      const view = scale?.getVisibleLogicalRange();
      const length = (p: Props) => overlay ? p.count : Math.max(0, ...panels.map(panel => panel.slots.length));
      const oldLength = previous && view && !reset && !seek ? length(previous) : 0;
      if (!overlay) panels = replayPanels(value.native, value.ranges, value.count, value.interval, calendarAligned);
      renderers.forEach(render => render(value));
      if (reset) {
        instances.forEach(chart => chart.timeScale().fitContent());
      } else if (seek) {
        instances.forEach(chart => chart.timeScale().scrollToRealTime());
      } else if (view && oldLength && value.count) {
        // Follow new sessions only if the user was already at the latest bar.
        const shift = view.to >= oldLength - 1 ? length(value) - oldLength : 0;
        instances.forEach(chart => chart.timeScale().setVisibleLogicalRange({
          from: view.from + shift, to: view.to + shift,
        }));
      }
      previous = value;
    };
    update.current(current.current);
    return () => { update.current = () => {}; charts.current = []; instances.forEach(chart => chart.remove()); };
  }, [overlay, elapsedAxis, kind, interval, average, volume, logarithmic, kospiIndex]);
  useEffect(() => { update.current(props); }, [props.ranges, props.native, props.count, props.markets, props.fit]);

  function download() {
    const images = charts.current.map(chart => chart.takeScreenshot());
    if (!images.length) return;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(...images.map(img => img.width)); canvas.height = images.reduce((sum, img) => sum + img.height, 0);
    const ctx = canvas.getContext("2d"); if (!ctx) return;
    let top = 0; for (const img of images) { ctx.drawImage(img, 0, top); top += img.height; }
    canvas.toBlob(blob => { if (!blob) return; const url = URL.createObjectURL(blob), link = document.createElement("a"); link.href = url; link.download = "stock-peer-replay.png"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); });
  }
  const comparisonAxis = calendarAligned ? "공통 거래일" : "경과 거래일";
  return <>
    <div className={`replayPlots ${overlay ? "isOverlay" : ""}`}>
      {(overlay ? [0] : [0, 1]).map(index => <div className="replayPlotPanel" key={index}>
        <div className="replayPlotHeading">{overlay ? "일봉 수익률 비교" : `${props.markets[index]?.name ?? (index === 0 ? "차트 A" : "차트 B")} · ${props.markets[index]?.ticker === "^KS11" ? "pt" : props.markets[index]?.currency ?? ""}`}<span>{overlay ? `${comparisonAxis} 기준` : "휠로 확대 · 드래그로 이동"}</span></div>
        <div className="replayPlotBody">
          <div ref={node => { hosts.current[index] = node; }} className="replayCanvas" role="img" aria-label={overlay ? `${comparisonAxis} 기준 수익률 비교 차트` : `${props.markets[index]?.name ?? "조회 중"} 리플레이 차트`} />
          {kospiIndex >= 0 && <span ref={hoverLabel} className="replayKospiHover" hidden />}
        </div>
      </div>)}
    </div>
    <div className="replayCanvasFooter"><span>차트: <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">TradingView Lightweight Charts™</a> · Copyright (c) 2025 TradingView, Inc. · Apache 2.0</span><button type="button" onClick={download}>차트 이미지 저장</button></div>
  </>;
}
