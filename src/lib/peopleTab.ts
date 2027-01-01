import type { CategoryId } from './types';
import { claimDue, isOpen, modeOf, type ClaimStatus, type RefundClaim, type RefundMode, soldValue } from './refunds';

/**
 * « Ardoise » (pure, testable): what each person owes across all their open claims (card spends,
 * culture-voucher spends, cash spends), and how money they give back settles those claims, the
 * oldest first. Gifts never count.
 */

/** Where the spend behind a claim was paid. */
export type SpendOrigin = 'carte' | 'cheques' | 'liquide';

export interface TabLine {
	/** Name as last typed. */
	who: string;
	/** Still owed (€). */
	owed: number;
	/** Open claims, oldest first. */
	claims: ClaimStatus[];
	/** Date of the oldest open claim. */
	since: string;
	overdue: number;
	/** Mode most of the open claims are paid back by (cash when any is cash). */
	mode: RefundMode;
	/** Owed per origin of the spends. */
	byOrigin: Partial<Record<SpendOrigin, number>>;
}

export interface Settlement {
	expenseKey: string;
	categoryId: CategoryId;
	amount: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** One name whatever its case, accents or spaces (« Léa », « lea »). */
export function personKey(who: string): string {
	return who.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');
}

/** Open claims oldest first (date, then the order they came in). */
function oldestFirst(statuses: readonly ClaimStatus[]): ClaimStatus[] {
	return statuses.map((s, i) => ({ s, i })).sort((a, b) => a.s.claim.date.localeCompare(b.s.claim.date) || a.i - b.i).map((x) => x.s);
}

/**
 * One line per person with money still owed (open claims of source « personne », gifts left out),
 * the largest debt first. `originOf` tells where each spend was paid (card when unknown).
 */
export function tabLines(statuses: readonly ClaimStatus[], originOf: (expenseKey: string) => SpendOrigin = () => 'carte'): TabLine[] {
	const groups = new Map<string, ClaimStatus[]>();
	for (const s of statuses) {
		if (s.claim.source !== 'personne' || !isOpen(s) || s.remaining <= 0.005) continue;
		const k = personKey(s.claim.who);
		if (!k) continue;
		groups.set(k, [...(groups.get(k) ?? []), s]);
	}
	return [...groups.values()]
		.map((list): TabLine => {
			const claims = oldestFirst(list);
			const byOrigin: TabLine['byOrigin'] = {};
			for (const s of claims) {
				const o = originOf(s.claim.expenseKey);
				byOrigin[o] = r2((byOrigin[o] ?? 0) + s.remaining);
			}
			return {
				who: claims[claims.length - 1]!.claim.who,
				owed: r2(claims.reduce((sum, s) => sum + s.remaining, 0)),
				claims,
				since: claims[0]!.claim.date,
				overdue: claims.filter((s) => s.state === 'overdue').length,
				mode: claims.some((s) => modeOf(s.claim) === 'liquide') ? 'liquide' : 'virement',
				byOrigin
			};
		})
		.sort((a, b) => b.owed - a.owed || a.since.localeCompare(b.since));
}

/**
 * Money given back (`amount` €) spread over open claims, the oldest first: each takes what it still
 * lacks until the money runs out (the last one may be paid in part). `left` is what was given beyond
 * everything owed.
 */
export function settleOldestFirst(statuses: readonly ClaimStatus[], amount: number): { parts: Settlement[]; left: number } {
	let left = r2(Math.max(0, amount));
	const parts: Settlement[] = [];
	for (const s of oldestFirst(statuses.filter(isOpen))) {
		if (left <= 0.005) break;
		const part = r2(Math.min(left, s.remaining));
		if (part <= 0.005) continue;
		parts.push({ expenseKey: s.claim.expenseKey, categoryId: s.claim.categoryId, amount: part });
		left = r2(left - part);
	}
	return { parts, left };
}

/** Settlements gathered by category (one wallet entry per category nets each spend in its own). */
export function byCategory(parts: readonly Settlement[]): { categoryId: CategoryId; amount: number }[] {
	const m = new Map<CategoryId, number>();
	for (const p of parts) m.set(p.categoryId, r2((m.get(p.categoryId) ?? 0) + p.amount));
	return [...m].map(([categoryId, amount]) => ({ categoryId, amount }));
}

/** Share typed as a percentage or in euros, turned into euros of a spend (null when not a share of it: ≤ 0 or above the spend). */
export function shareAmount(spend: number, value: number, unit: '%' | '€'): number | null {
	if (!(value > 0) || !(spend > 0)) return null;
	const v = unit === '%' ? r2((spend * value) / 100) : r2(value);
	return v <= r2(spend) + 0.005 ? v : null;
}

/** What a person owes on a claim as a percentage of the spend, for the form (100 when unknown). */
export function sharePercent(claim: RefundClaim): number {
	if (!(claim.expected > 0)) return 100;
	if (claim.shared && claim.share === undefined) return 50;
	const due = modeOf(claim) === 'cadeau' ? (claim.share ?? claim.expected) : claimDue(claim);
	return Math.round((due / (claim.resale ? soldValue(claim) : claim.expected)) * 1000) / 10;
}
