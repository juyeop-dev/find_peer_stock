import type { ReplayInterval, ReplaySettings } from "../dataClient/chartReplay";
import { MobileDetails } from "./MobileLayout";

interface Props {
  settings: ReplaySettings;
  candleAvailable: boolean;
  patch: (changes: Partial<ReplaySettings>) => void;
  fit: () => void;
}

export function ReplayToolbar({ settings, candleAvailable, patch, fit }: Props) {
  return (
    <MobileDetails label="차트 설정">
    <div className="replayToolbar">
      <div className="replaySegment" role="group" aria-label="비교 레이아웃"><button type="button" aria-pressed={!settings.overlay} onClick={() => patch({ overlay: false })}>나란히 보기</button><button type="button" aria-pressed={settings.overlay} onClick={() => patch({ overlay: true })}>수익률 겹쳐 보기</button></div>
      <label>봉 간격<select aria-label="리플레이 봉 간격" value={settings.interval} disabled={settings.overlay} onChange={event => patch({ interval: event.target.value as ReplayInterval })}><option value="day">일</option><option value="week">주</option><option value="month">월</option></select></label>
      <label>차트 종류<select aria-label="리플레이 차트 종류" value={settings.overlay || !candleAvailable ? "line" : settings.kind} disabled={settings.overlay} onChange={event => patch({ kind: event.target.value as ReplaySettings["kind"] })}><option value="line">선</option><option value="candles" disabled={!candleAvailable}>캔들 (OHLC 제공 종목)</option></select></label>
      <label><input type="checkbox" checked={settings.average} disabled={settings.overlay} onChange={event => patch({ average: event.target.checked })} />MA 20</label>
      <label><input type="checkbox" checked={settings.volume} disabled={settings.overlay} onChange={event => patch({ volume: event.target.checked })} />거래량</label>
      <label><input type="checkbox" checked={settings.logarithmic} disabled={settings.overlay} onChange={event => patch({ logarithmic: event.target.checked })} />로그 축</label>
      <button type="button" onClick={fit}>화면 맞춤</button>
    </div>
    </MobileDetails>
  );
}
