/**
 * Natixis Interépargne (#448): the savings answer of the site turned into what the savings card
 * already holds for a PDF notice — one holding per fund and availability date, the plan totals —
 * and into the « situation » (total, amount paid in). Pure; fields the site does not send are
 * skipped, never guessed.
 */

import { normalizeFund, type FundHolding, type NatixisNotice } from './pdfNatixis';

export interface InterepargneSituation {
	date: string;
	total: number;
	/** Paid in so far: the total less the gains the site gives. */
	invested: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const record = (v: unknown): Record<string, unknown> | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v as unknown[]).map(record).filter((x): x is Record<string, unknown> => x !== null) : []);
const money = (v: unknown): number | null => {
	const value = record(v)?.value;
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
};
const day = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

/** The plan of a product: its retirement plan is the card's PERCOL, every other one its PEI. */
const planOf = (item: Record<string, unknown>): FundHolding['plan'] => (item.family === 'PER' || item.displayableProductCode === 'PERCOL' ? 'PERCOL' : 'PEI');

/** Funds of a compartment: its own, or those of its sub-compartments (a compartment holds one or the other). */
function optionsOf(compartment: Record<string, unknown>): Record<string, unknown>[] {
	return [...list(compartment.investmentOptions), ...list(compartment.subCompartments).flatMap((sub) => list(sub.investmentOptions))];
}

/**
 * The notice of a savings answer; null when it has no fund to show. A fund held under several
 * compartments or with several availability dates gives one holding per date; no date on the
 * retirement plan means « retraite », an amount already free takes the valuation day.
 */
export function interepargneNotice(answer: unknown): NatixisNotice | null {
	const root = record(answer);
	const info = record(root?.additionalInformation);
	const valuedAt = day(info?.date);
	if (!root || !valuedAt) return null;
	const merged = new Map<string, FundHolding>();
	let totalPei = 0;
	let totalPercol = 0;
	for (const item of list(root.items)) {
		const plan = planOf(item);
		const amount = money(item.amount) ?? 0;
		if (plan === 'PERCOL') totalPercol += amount;
		else totalPei += amount;
		for (const compartment of list(item.compartments)) {
			for (const option of optionsOf(compartment)) {
				const label = typeof option.label === 'string' ? option.label : '';
				const fund = normalizeFund(label) || label.toUpperCase().replace(/\s+/g, ' ').trim();
				if (!fund) continue;
				const last = record(option.lastValue);
				const shareValue = money(last?.amount) ?? 0;
				const fundDay = day(last?.date) ?? valuedAt;
				const perf = typeof option.percentagePerformance1year === 'number' ? option.percentagePerformance1year : undefined;
				for (const part of list(option.availabilities)) {
					const partAmount = money(part.amount);
					if (partAmount === null || partAmount === 0) continue;
					const availableAt = day(part.availabilityDate) ?? (plan === 'PERCOL' ? 'retraite' : part.available === true ? valuedAt : 'inconnue');
					const key = `${plan}|${fund}|${availableAt}`;
					const known = merged.get(key);
					const shares = typeof part.units === 'number' ? part.units : 0;
					if (known) merged.set(key, { ...known, shares: Math.round((known.shares + shares) * 10000) / 10000, amount: r2(known.amount + partAmount) });
					else merged.set(key, { fund, availableAt, shareValue, shares, amount: r2(partAmount), valuedAt: fundDay, plan, ...(perf !== undefined ? { perfY: perf } : {}) });
				}
			}
		}
	}
	const holdings = [...merged.values()].sort((a, b) => a.plan.localeCompare(b.plan) || a.fund.localeCompare(b.fund) || a.availableAt.localeCompare(b.availableAt));
	if (holdings.length === 0) return null;
	const total = money(info?.amount) ?? r2(totalPei + totalPercol);
	return { holdings, totalPei: r2(totalPei), totalPercol: r2(totalPercol), total: r2(total), availability: [], valuedAt, stats: { candidates: holdings.length, matched: holdings.length } };
}

/** The situation of a savings answer: the total of the day and what was paid in; null without the total or the gains. */
export function interepargneSituation(answer: unknown): InterepargneSituation | null {
	const info = record(record(answer)?.additionalInformation);
	const date = day(info?.date);
	const total = money(info?.amount);
	const gains = money(info?.gainsOrLossesAmount);
	if (!date || total === null || gains === null) return null;
	return { date, total: r2(total), invested: r2(total - gains) };
}
