import type { SectorPeriod, SectorSnapshot, SectorStock } from "../frontend/src/dataClient/sectorRankings";
import type { StockHistory } from "../frontend/src/dataClient/stockHistoryClient";

export const sectorReturnPeriods: readonly SectorPeriod[];
export function emptySectorReturns(): Record<SectorPeriod, number | null>;
export function atOrBefore<T extends {date: string}>(points: T[], date: string): T | undefined;
export function returnReferenceDates(date: string): Record<SectorPeriod, string>;
export function priceSectorMembers(snapshot: SectorSnapshot, stocks: SectorStock[], histories: StockHistory[]): SectorStock[];
