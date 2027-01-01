/**
 * Insights of the Énergie page (« Repères »): short sentences built by the page's analyses (weather
 * normalised comparison, best offer, standby, holidays, forecast, DPE…), each with what is at stake,
 * ranked so the one to act on comes first.
 */

/** warn: something to act on; good: a saving made or found; info: a fact worth knowing. */
export type InsightTone = 'warn' | 'good' | 'info';

export interface EnergyInsight {
	/** Stable id (one per kind and subject), used as the list key. */
	id: string;
	tone: InsightTone;
	/** One short French sentence. */
	text: string;
	/** Longer explanation (tooltip): how it was computed, from which data. */
	detail?: string;
	/** Euros a year at stake (positive: to save or saved), for the ranking and the chip. */
	euros?: number;
	/** `euros` is a one-off amount (a trip, some days), not a yearly one: the chip shows « € », not « €/an ». */
	once?: boolean;
}

const ORDER: Record<InsightTone, number> = { warn: 0, good: 1, info: 2 };

/** Warnings first, then savings, then facts; inside each, the larger stake first. */
export function rankInsights(list: readonly EnergyInsight[]): EnergyInsight[] {
	return [...list].sort((a, b) => ORDER[a.tone] - ORDER[b.tone] || Math.abs(b.euros ?? 0) - Math.abs(a.euros ?? 0) || a.id.localeCompare(b.id));
}
