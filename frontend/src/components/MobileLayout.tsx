import { useId, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";

const mobile = window.matchMedia("(max-width: 720px)");
function subscribe(update: () => void) {
  mobile.addEventListener("change", update);
  return () => mobile.removeEventListener("change", update);
}
export function useMobile() {
  return useSyncExternalStore(subscribe, () => mobile.matches);
}

export function MobileDetails({ label, children }: { label: ReactNode; children: ReactNode }) {
  const small = useMobile();
  return small ? <details className="mobileDetails"><summary>{label}</summary>{children}</details> : <>{children}</>;
}

interface CalendarProps {
  date: string;
  records: readonly { date: string }[];
  onSelect: (date: string) => void;
  onLatest: () => void;
  markets?: readonly { id: string; label: string }[];
  market?: string;
  onMarket?: (id: string) => void;
  children: (select: (date: string) => void, latest: () => void) => ReactNode;
}

// Reuse each page's calendar, including its own holiday and missing-data rules.
export function MobileCalendar({ date, records, onSelect, onLatest, markets, market, onMarket, children }: CalendarProps) {
  const small = useMobile();
  const [open, setOpen] = useState(false);
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  if (!small) return <>{children(onSelect, onLatest)}</>;

  let previous = "", next = "";
  for (const row of records) {
    if (row.date < date && row.date > previous) previous = row.date;
    if (row.date > date && (!next || row.date < next)) next = row.date;
  }
  function close() {
    if (!open) return;
    setOpen(false);
    toggle.current?.focus();
  }
  function select(value: string) { close(); onSelect(value); }
  function latest() { close(); onLatest(); }

  return <div className="mobileCalendar">
    <div className="mobileDateBar">
      {markets && <select aria-label="조회 시장" value={market} onChange={event => { close(); onMarket?.(event.target.value); }}>
        {markets.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select>}
      <button type="button" aria-label="이전 기록" disabled={!previous} onClick={() => select(previous)}>‹</button>
      <button type="button" className="dateToggle" ref={toggle} aria-label={`날짜 선택 ${date}`} aria-expanded={open}
        aria-controls={id} onClick={() => setOpen(!open)}><span className="dateYear">{date.slice(0, 4)}.</span>{date.slice(5).replace("-", ".")} {open ? "▴" : "▾"}</button>
      <button type="button" aria-label="다음 기록" disabled={!next} onClick={() => select(next)}>›</button>
      <button type="button" onClick={latest}>최신</button>
    </div>
    <div id={id} hidden={!open}>{children(select, latest)}</div>
  </div>;
}

export function MobileTable({ children }: { children: ReactNode }) {
  const small = useMobile();
  const [full, setFull] = useState(false);
  if (!small) return <>{children}</>;
  return <div className={full ? "fullTable" : "compactTable"}>
    <button type="button" className="tableToggle" aria-pressed={full} onClick={() => setFull(!full)}>
      {full ? "핵심 열만 보기" : "전체 열 보기 ↔"}
    </button>
    {children}
  </div>;
}
