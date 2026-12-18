import { MobileDetails } from "./MobileLayout";
import { changeTone, formatChange, formatPrice, quoteRefreshNotice } from "../dataClient/formatters";
import type { QuoteSnapshot } from "../dataClient/types";
import { SourceMeta } from "./SourceMeta";

interface QuoteSummaryProps {
  quote: QuoteSnapshot;
  generatedAt: string;
  priceLabel: string;
}

export function QuoteSummary({ quote, generatedAt, priceLabel }: QuoteSummaryProps) {
  const tone = changeTone(quote);
  const refreshNotice = quoteRefreshNotice(quote);

  return (
    <section className="quoteSummary" aria-label="가격 요약">
      <div>
        <span className="eyebrow">{priceLabel}</span>
        <div className="priceLine">{formatPrice(quote)}</div>
        <div className={`changeLine ${tone}`}>{formatChange(quote)}</div>
      </div>
      <MobileDetails label="가격 기준과 출처">
        <SourceMeta generatedAt={generatedAt} quote={quote} />
      </MobileDetails>
      {refreshNotice ? <p className="quoteError" role="status">{refreshNotice}</p> : null}
    </section>
  );
}
