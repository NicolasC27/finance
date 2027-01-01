import { DEFAULT_TARIFF, TRV_OFF_PEAK, addDays, isOffPeak, type Reading, type StoredContract } from './linky';
import { TEMPO_PEAK_FROM, TEMPO_PEAK_TO, type TempoColour } from './tempo';

/**
 * Best electricity offer replayed on the real load: the last year of days priced at the current
 * offer, the regulated Base, Heures creuses and Tempo. Days with a load curve are priced half hour
 * by half hour; days with only a daily Linky reading get the hour split of the average curve day,
 * so a short curve still weighs the winter (and its red Tempo days) at its real level.
 */

/** Prices of one offer, taxes included; Tempo prices by colour (blue, white, red). */
export type OfferPrices =
	| { kind: 'base'; label: string; yearly: number; kwh: number }
	| { kind: 'offPeak'; label: string; yearly: number; peak: number; offPeak: number }
	| { kind: 'tempo'; label: string; yearly: number; peak: [number, number, number]; offPeak: [number, number, number] };

/**
 * Regulated « Tarif bleu » 6 kVA from 1 August 2026, taxes included: CRE deliberation n° 2026-147
 * of 15 July 2026, grids with taxes as published by Selectra
 * (selectra.info/energie/actualites/marche/nouveaux-prix-electricite-tarif-bleu-1er-aout-2026).
 * Base and Heures creuses: 190,35 €/year; Tempo: 189,63 €/year. To update each February and August.
 */
export const TRV_TEMPO = {
	yearly: 189.63,
	peak: [0.1654, 0.1921, 0.7295] as [number, number, number],
	offPeak: [0.1356, 0.1536, 0.1615] as [number, number, number],
	label: 'Tarif bleu Tempo 6 kVA, août 2026'
};

/** Subscription of the regulated Base and Heures creuses options, 6 kVA, August 2026 (€/year). */
const TRV_YEARLY = 190.35;

/** The three regulated offers compared with the current one. */
export const REGULATED_OFFERS: readonly OfferPrices[] = [
	{ kind: 'base', label: 'Base', yearly: TRV_YEARLY, kwh: DEFAULT_TARIFF.kwh },
	{ kind: 'offPeak', label: 'Heures creuses', yearly: TRV_YEARLY, peak: TRV_OFF_PEAK.peak, offPeak: TRV_OFF_PEAK.offPeak },
	{ kind: 'tempo', label: 'Tempo', yearly: TRV_TEMPO.yearly, peak: TRV_TEMPO.peak, offPeak: TRV_TEMPO.offPeak }
];

/** Energy of one day split by the periods the offers price apart (kWh). */
export interface DayEnergy {
	day: string;
	kwh: number;
	/** In the configured off-peak range. */
	offPeak: number;
	/** 0 h–6 h (Tempo: end of the previous day's off-peak), 6 h–22 h, 22 h–24 h. */
	early: number;
	peak: number;
	late: number;
	/** From the load curve (else from the daily reading and the average curve day). */
	measured: boolean;
}

const complete = (d: readonly number[] | undefined): d is number[] => !!d && d.length === 48 && d.every((w) => w >= 0);

function splitDay(day: string, slots: readonly number[], range: [number, number]): DayEnergy {
	const out: DayEnergy = { day, kwh: 0, offPeak: 0, early: 0, peak: 0, late: 0, measured: true };
	slots.forEach((w, i) => {
		const e = w / 2000;
		out.kwh += e;
		if (isOffPeak(i, range)) out.offPeak += e;
		if (i < TEMPO_PEAK_FROM) out.early += e;
		else if (i < TEMPO_PEAK_TO) out.peak += e;
		else out.late += e;
	});
	return out;
}

/**
 * Days of [from, to] with their energy split: curve days measured, the other days with a Linky
 * reading split like the average curve day (of the range, else of the whole curve). Null without
 * any complete curve day.
 */
export function dayEnergies(curve: Record<string, number[]>, readings: readonly Reading[], from: string, to: string, range: [number, number]): DayEnergy[] | null {
	const measured = Object.keys(curve)
		.filter((d) => complete(curve[d]))
		.sort()
		.map((d) => splitDay(d, curve[d]!, range));
	const inRange = measured.filter((d) => d.day >= from && d.day <= to);
	const shape = inRange.length ? inRange : measured;
	const total = shape.reduce((s, d) => s + d.kwh, 0);
	if (!total) return null;
	const share = (k: 'offPeak' | 'early' | 'peak' | 'late') => shape.reduce((s, d) => s + d[k], 0) / total;
	const shares = { offPeak: share('offPeak'), early: share('early'), peak: share('peak'), late: share('late') };
	const byDay = new Map(inRange.map((d) => [d.day, d]));
	for (const [day, wh] of readings) {
		if (day < from || day > to || byDay.has(day) || !(wh >= 0)) continue;
		const kwh = wh / 1000;
		byDay.set(day, { day, kwh, offPeak: kwh * shares.offPeak, early: kwh * shares.early, peak: kwh * shares.peak, late: kwh * shares.late, measured: false });
	}
	return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/** Energy cost of a day at an offer; null for Tempo when the day's colour is unknown. */
export function dayCost(o: OfferPrices, d: DayEnergy, colours: Readonly<Record<string, TempoColour>>): number | null {
	if (o.kind === 'base') return d.kwh * o.kwh;
	if (o.kind === 'offPeak') return d.offPeak * o.offPeak + (d.kwh - d.offPeak) * o.peak;
	const c = colours[d.day];
	if (!c) return null;
	const before = colours[addDays(d.day, -1)] ?? c;
	return d.early * o.offPeak[before - 1]! + d.peak * o.peak[c - 1]! + d.late * o.offPeak[c - 1]!;
}

export interface OfferCost {
	id: 'current' | OfferPrices['kind'];
	label: string;
	/** Energy over a year (scaled when the days cover less), subscription for a year, and both. */
	energy: number;
	subscription: number;
	total: number;
}

export interface OfferComparison {
	/** Offers priced, cheapest first (Tempo left out when colours are missing). */
	offers: OfferCost[];
	current: OfferCost;
	best: OfferCost;
	/** Yearly saving of the best offer against the current one (0 when the current one is the best). */
	saving: number;
	kwh: number;
	days: number;
	measuredDays: number;
	/** Days without a Tempo colour (Tempo not priced when above 0). */
	tempoMissing: number;
	redDays: number;
	/** Tempo energy cost of the red days over a year. */
	redCost: number;
}

/** Fewest days worth a comparison. */
export const OFFER_MIN_DAYS = 28;

/** The current offer and the regulated ones priced on the days, over a year; null under OFFER_MIN_DAYS days. */
export function compareOffers(
	days: readonly DayEnergy[],
	colours: Readonly<Record<string, TempoColour>>,
	current: OfferPrices,
	regulated: readonly OfferPrices[] = REGULATED_OFFERS
): OfferComparison | null {
	if (days.length < OFFER_MIN_DAYS) return null;
	const scale = days.length < 365 ? 365 / days.length : 1;
	let tempoMissing = 0;
	let redDays = 0;
	let redCost = 0;
	const tempo = regulated.find((o) => o.kind === 'tempo');
	for (const d of days) {
		if (!colours[d.day]) tempoMissing++;
		else if (colours[d.day] === 3) {
			redDays++;
			if (tempo) redCost += dayCost(tempo, d, colours) ?? 0;
		}
	}
	const price = (o: OfferPrices, id: OfferCost['id']): OfferCost | null => {
		let energy = 0;
		let priced = 0;
		for (const d of days) {
			const c = dayCost(o, d, colours);
			if (c === null) continue;
			energy += c;
			priced++;
		}
		if (!priced) return null;
		energy *= priced < 365 ? 365 / priced : 1;
		return { id, label: o.label, energy, subscription: o.yearly, total: energy + o.yearly };
	};
	const now = price(current, 'current');
	if (!now) return null;
	const offers = [now, ...regulated.map((o) => price(o, o.kind)).filter((o): o is OfferCost => !!o)].sort((a, b) => a.total - b.total);
	const best = offers[0]!;
	return {
		offers,
		current: now,
		best,
		saving: Math.max(0, now.total - best.total),
		kwh: days.reduce((s, d) => s + d.kwh, 0) * scale,
		days: days.length,
		measuredDays: days.filter((d) => d.measured).length,
		tempoMissing,
		redDays,
		redCost: redCost * scale
	};
}

/** Prices of a contract read from its PDF: Tempo with its six prices, else HP/HC, else Base; null without them. */
export function contractOffer(c: StoredContract, label = 'Ton offre'): OfferPrices | null {
	const p = (k: string) => c.kwh[k]?.ttc;
	const yearly = c.monthlyTTC * 12;
	const colours = ['bleu', 'blanc', 'rouge'] as const;
	const hp = colours.map((k) => p(`${k}-hp`));
	const hc = colours.map((k) => p(`${k}-hc`));
	if ([...hp, ...hc].every((x) => typeof x === 'number' && x > 0)) return { kind: 'tempo', label, yearly, peak: hp as [number, number, number], offPeak: hc as [number, number, number] };
	if (p('hp') && p('hc')) return { kind: 'offPeak', label, yearly, peak: p('hp')!, offPeak: p('hc')! };
	return p('base') ? { kind: 'base', label, yearly, kwh: p('base')! } : null;
}
