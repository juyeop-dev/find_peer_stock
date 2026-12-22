import { useEffect } from "react";
import type { ReplaySettings } from "../dataClient/chartReplay";

interface Props {
  settings: ReplaySettings;
  ready: boolean;
  count: number;
  maximum: number;
  playing: boolean;
  setPlaying: (playing: boolean) => void;
  patch: (changes: Partial<ReplaySettings>) => void;
  followLatest: () => void;
  today: string;
}

export function ReplayTransport({ settings, ready, count, maximum, playing, setPlaying, patch, followLatest, today }: Props) {
  useEffect(() => {
    if (!playing) return;
    if (!ready || count >= maximum) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      patch({ count: count + 1 >= maximum ? null : count + 1 });
    }, 1000 / settings.speed);
    return () => window.clearTimeout(timer);
  }, [playing, ready, count, maximum, settings.speed, patch, setPlaying]);

  function seek(position: number) {
    setPlaying(false);
    patch({ count: position >= maximum ? null : position });
  }

  function togglePlayback() {
    if (count >= maximum) patch({ count: 1 });
    setPlaying(!playing);
  }

  return (
    <div className="replayTransport" role="group" aria-label="리플레이 재생 제어">
      <button type="button" disabled={!ready} onClick={() => seek(1)} aria-label="리플레이 처음으로">↤ 처음</button>
      <button type="button" disabled={!ready || count <= 1} onClick={() => seek(count - 1)} aria-label="리플레이 이전 봉">이전 봉</button>
      <button type="button" className="replayPlay" disabled={!ready} aria-pressed={playing} onClick={togglePlayback}>{playing ? "일시정지" : "재생"}</button>
      <button type="button" disabled={!ready || count >= maximum} onClick={() => seek(count + 1)} aria-label="리플레이 다음 봉">다음 봉</button>
      <label>속도<select aria-label="리플레이 속도" value={settings.speed} onChange={event => patch({ speed: Number(event.target.value) })}>{[1, 2, 5, 10].map(speed => <option value={speed} key={speed}>{speed}봉/초</option>)}</select></label>
      <output aria-label="리플레이 진행" data-replay-count={count} data-replay-max={maximum}>{ready ? `${count} / ${maximum} 거래일` : "자료 확인 중"}</output>
      <input type="range" min={1} max={maximum} value={count} disabled={!ready} aria-label="리플레이 위치" onChange={event => seek(Number(event.target.value))} />
      <button type="button" disabled={!ready || settings.count === null} onClick={() => seek(maximum)}>끝으로</button>
      <button type="button" onClick={followLatest} disabled={settings.selections.some(row => row.start > today)}
        aria-pressed={settings.count === null && settings.selections.every(row => row.end === today)}
        title="두 차트의 종료일을 오늘로 맞추고 최신 봉을 따라갑니다">최신 봉 따라가기</button>
    </div>
  );
}
