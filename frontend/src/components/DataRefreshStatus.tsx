import { MobileDetails } from "./MobileLayout";
import { useEffect, useState } from "react";
import { formatDateTime } from "../dataClient/formatters";

interface DataRefreshStatusProps {
  refreshing: boolean;
  lastCheckedAt?: string | null;
  generatedAt?: string;
  lastSourceAt?: string | null;
  cadence?: "quote" | "daily" | "turnover-korea" | "turnover-history" | "semiconductor" | "stock-history" | "credit" | "sectors" | "sector-history" | "investors" | "rebounds";
  onRefresh: () => void;
}

export function DataRefreshStatus({ refreshing, lastCheckedAt, lastSourceAt, generatedAt, cadence = "quote", onRefresh }: DataRefreshStatusProps) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  // The daily archive changes only after a market close, but its published
  // index should still be checked by the same site-wide deployment heartbeat.
  const freshnessTime = lastSourceAt ?? generatedAt;
  const delayed = !["credit", "rebounds", "sector-history", "turnover-korea", "turnover-history", "investors", "stock-history"].includes(cadence)
    && Boolean(freshnessTime && now - new Date(freshnessTime).getTime() > 20 * 60_000);

  return (
    <>
      <div className="dataRefreshStatus">
        <MobileDetails label="갱신 정보">
        <p>
          <span>{cadence === "rebounds"
            ? "국내 반등 종목은 장 마감 후 일봉으로 계산합니다. 15:50부터 수집하며, 새로고침하면 저장된 반등 기록을 다시 불러옵니다."
            : cadence === "investors"
            ? "새로고침하면 선택한 거래일의 매수·매도 금액과 시장 지수를 원본에서 다시 조회합니다."
            : cadence === "credit"
            ? "새로고침하면 금융투자협회 원본에서 최신 발표값을 조회합니다."
            : cadence === "sector-history"
            ? "새로고침하면 선택한 날짜의 저장된 섹터 기록을 다시 불러옵니다. 최신 값은 '최신 기록'에서 조회하세요."
            : cadence === "sectors"
            ? "새로고침하면 국내 전체 종목의 업종·수익률·거래대금·시가총액을 원본에서 다시 조회합니다."
            : cadence === "semiconductor"
            ? "새로고침하면 현재가·일봉·투자 지표·실적을 원본 제공처에서 조회합니다."
            : cadence === "stock-history"
            ? "새로고침하면 정규장 일봉과 최신 기업 정보를 조회합니다."
            : cadence === "daily"
            ? "새로고침하면 최신 목록과 현재가를 원본에서 조회합니다. 과거 기록은 보존됩니다."
            : cadence === "turnover-korea"
            ? "한국 거래대금 순위는 정규장 15:30 마감 기준입니다. 제공처 지연을 고려해 15:50부터 수집하며, 새로고침은 저장된 마감 순위를 다시 불러옵니다."
            : cadence === "turnover-history"
            ? "과거 한국 거래대금은 KRX 일별 확정 자료로 복원했습니다. 시간외가 포함될 수 있어 15:30 마감 기록과 구분하며, 새로고침은 저장된 순위를 다시 불러옵니다."
            : "새로고침하면 표시된 종목의 현재 값을 원본 제공처에서 직접 조회합니다."}</span>
          {lastSourceAt ? <span className="sourceFetchedAt">원본 조회 완료 · {formatDateTime(lastSourceAt)}</span> : null}
          {lastCheckedAt ? <span>브라우저 확인 · {formatDateTime(lastCheckedAt)}</span> : null}
        </p>
        </MobileDetails>
        <button type="button" className="refreshButton" disabled={refreshing} onClick={onRefresh}>
          {refreshing ? "조회 중…" : "새로고침"}
        </button>
      </div>
      {delayed ? <p className="dataAgeNotice" role="status">
        데이터 생성 후 20분 이상 지났습니다. 자동 업데이트가 지연될 수 있어요.
        {" "}{lastSourceAt ? "마지막 원본 조회" : "마지막 생성"} · {formatDateTime(freshnessTime!)}
      </p> : null}
    </>
  );
}
