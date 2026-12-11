import { useCallback } from "react";
import { useParams } from "react-router-dom";
import { ErrorNotice } from "../components/ErrorNotice";
import { LoadingSpinner } from "../components/LoadingSpinner";
import { PeerGroupSection } from "../components/PeerGroupSection";
import { QuoteSummary } from "../components/QuoteSummary";
import { StockHeader } from "../components/StockHeader";
import { getStockSummary } from "../dataClient/staticStockDataClient";
import { usePollingData } from "../dataClient/usePollingData";
import { DataRefreshStatus } from "../components/DataRefreshStatus";
import { formatMarketCap } from "../dataClient/formatters";
import type { StockSummary } from "../dataClient/types";
import { StockHistoryChart } from "../components/StockHistoryChart";
import { StockInformationPanel } from "../components/StockInformationPanel";
import { applyQuote } from "../dataClient/liveStockDataClient";
import { useStockQuote } from "../dataClient/useStockQuote";

export function StockPage() {
  const params = useParams();
  const ticker = params.ticker ? decodeURIComponent(params.ticker) : "";
  const loadSummary = useCallback((signal: AbortSignal, fromSource = false, current?: StockSummary | null) => getStockSummary(ticker, signal, fromSource, current), [ticker]);
  const { data, error, loading, refreshing, lastCheckedAt, lastSourceAt, refresh } = usePollingData(ticker ? loadSummary : null);
  const summary = data?.company.ticker.toUpperCase() === ticker.toUpperCase() ? data : null;
  const live = useStockQuote(ticker);
  const quote = summary ? applyQuote(summary.quote) : null;
  const liveShown = live.quote && quote?.fetched_at === live.quote.fetched_at;
  const priceLabel = liveShown ? live.quote?.status === "stale" || live.error ? "최근 확인 가격" : "제공처 최신 가격"
    : live.refreshing ? "저장 가격 · 현재가 조회 중" : live.error ? "저장 가격 · 최신 조회 실패" : "저장 가격";

  return (
    <main className="pageShell stockDetailPage">
      {loading ? <LoadingSpinner /> : null}
      {error ? <ErrorNotice message={error} /> : null}
      {!ticker ? <ErrorNotice message="티커가 없습니다." /> : null}

      <DataRefreshStatus refreshing={refreshing || live.refreshing} lastCheckedAt={lastCheckedAt}
        generatedAt={summary?.generated_at} lastSourceAt={liveShown ? live.quote?.fetched_at : lastSourceAt} onRefresh={refresh} />

      {summary && quote ? (
        <>
          <StockHeader company={summary.company} />
          <QuoteSummary
            generatedAt={summary.generated_at}
            quote={quote}
            priceLabel={priceLabel}
          />
          <StockHistoryChart ticker={ticker} name={summary.company.name_kr} currency={quote.currency} refreshKey={lastSourceAt ?? undefined} />
          <StockInformationPanel ticker={ticker} refreshKey={lastSourceAt ?? undefined} />

          <section className="companyInfo">
            <div>
              <span className="eyebrow">기업 정보</span>
              <p>{summary.company.market_note || summary.company.theme || "등록된 설명이 없습니다."}</p>
            </div>
            <dl>
              <div>
                <dt>시가총액</dt>
                <dd>{formatMarketCap(quote)}</dd>
              </div>
              <div>
                <dt>순위</dt>
                <dd>준비 중</dd>
              </div>
            </dl>
          </section>

          <div className="peerStack">
            {summary.peer_groups.length > 0 ? (
              summary.peer_groups.map((group) => (
                <PeerGroupSection
                  key={JSON.stringify([summary.company.ticker, group.group.name, group.group.summary])}
                  group={group}
                />
              ))
            ) : (
              <section className="emptyPeer">
                <h2>Peer 기업</h2>
                <p>등록된 peer 그룹이 없습니다.</p>
              </section>
            )}
          </div>
        </>
      ) : null}
    </main>
  );
}
