import type { SectorSnapshot, SectorStock } from "./sectorRankings";
import { loadSectorHistories } from "./sectorExplorer";
import { priceSectorMembers } from "../../../shared/sector-returns.mjs";

export { emptySectorReturns, priceSectorMembers, returnReferenceDates } from "../../../shared/sector-returns.mjs";

export async function loadSectorReturns(snapshot: SectorSnapshot, stocks: SectorStock[], signal: AbortSignal) {
  const {values, errors} = await loadSectorHistories(stocks, signal);
  return { stocks: priceSectorMembers(snapshot, stocks, values), errors };
}
