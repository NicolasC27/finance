import type { CategoryId, Transaction } from './types';
import { ruleFor, txKey, type CatRule } from './categories';
import { keyIncludesKeyword, merchantKey } from './merchant';
import { signedAmount } from './data';

/**
 * What the learned rules do (pure module, for the rules panel): the operations each rule
 * categorises and when it last did, the manual choices that contradict it, the rules a more
 * precise one overrides, the rules worth creating from repeated manual choices, and how many
 * operations an edited keyword would take.
 */

export interface RuleUsage {
	/** Operations the rule categorises today (no manual choice, no longer rule winning). */
	count: number;
	/** Their amounts, absolute, summed. */
	total: number;
	/** Latest booking date among them ('' when none). */
	last: string;
	/** Operations the rule matches but that were set by hand to another category (a trip aside). */
	contradicted: number;
}

const EMPTY: RuleUsage = { count: 0, total: 0, last: '', contradicted: 0 };

/** Usage of every rule, in one pass over the operations. */
export function ruleUsage(txs: readonly Transaction[], rules: CatRule[], overrides: Record<string, CategoryId>): Map<string, RuleUsage> {
	const out = new Map<string, RuleUsage>();
	for (const tx of txs) {
		const r = ruleFor(tx, rules);
		if (!r) continue;
		const u = out.get(r.keyword) ?? { ...EMPTY };
		const manual = overrides[txKey(tx)];
		if (manual) {
			if (manual !== r.categoryId && manual !== 'vacances') u.contradicted++;
		} else {
			u.count++;
			u.total += Math.abs(signedAmount(tx));
			if (tx.booking_date > u.last) u.last = tx.booking_date;
		}
		out.set(r.keyword, u);
	}
	return out;
}

export function usageOf(usage: Map<string, RuleUsage>, keyword: string): RuleUsage {
	return usage.get(keyword) ?? EMPTY;
}

/** For each rule, the broader rules of another category it beats (its keyword contains theirs). */
export function ruleOverlaps(rules: readonly CatRule[]): Map<string, CatRule[]> {
	const out = new Map<string, CatRule[]>();
	for (const r of rules) {
		const beaten = rules.filter((o) => o !== r && o.categoryId !== r.categoryId && o.keyword.length < r.keyword.length && keyIncludesKeyword(r.keyword, o.keyword));
		if (beaten.length) out.set(r.keyword, beaten);
	}
	return out;
}

export interface RuleSuggestion {
	keyword: string;
	categoryId: CategoryId;
	/** Operations of this merchant set by hand to that category. */
	count: number;
}

/** Fewest manual choices, all the same, before a rule is suggested. */
export const SUGGEST_FROM = 2;

/**
 * Rules worth creating: merchants set by hand to the same category at least twice, with no rule
 * giving that category already, no rule on that very keyword (changing it goes through the
 * preview), no generic keyword (PAYPAL, VIR…), not refused before, and not split: another category chosen as often for the same merchant leaves it out.
 */
export function ruleSuggestions(
	txs: readonly Transaction[],
	rules: CatRule[],
	overrides: Record<string, CategoryId>,
	dismissed: readonly string[],
	isGeneric: (keyword: string) => boolean
): RuleSuggestion[] {
	const by = new Map<string, Map<CategoryId, number>>();
	for (const tx of txs) {
		const manual = overrides[txKey(tx)];
		if (!manual || manual === 'autre' || manual === 'vacances') continue;
		if (ruleFor(tx, rules)?.categoryId === manual) continue;
		const keyword = merchantKey(tx.remittance_information);
		if (!keyword || keyword.length < 3 || isGeneric(keyword) || dismissed.includes(keyword)) continue;
		const cats = by.get(keyword) ?? new Map<CategoryId, number>();
		cats.set(manual, (cats.get(manual) ?? 0) + 1);
		by.set(keyword, cats);
	}
	const ruled = new Set(rules.map((r) => r.keyword));
	const out: RuleSuggestion[] = [];
	for (const [keyword, cats] of by) {
		if (ruled.has(keyword)) continue;
		const ranked = [...cats].sort((a, b) => b[1] - a[1]);
		const [categoryId, count] = ranked[0]!;
		if (count < SUGGEST_FROM || (ranked[1] && ranked[1][1] * 2 >= count)) continue;
		out.push({ keyword, categoryId, count });
	}
	return out.sort((a, b) => b.count - a.count || a.keyword.localeCompare(b.keyword));
}

/** Operations a rule would categorise once its keyword `from` becomes `to` (no manual choice, no longer rule winning). */
export function keywordReach(txs: readonly Transaction[], rules: CatRule[], overrides: Record<string, CategoryId>, from: string, to: string, categoryId: CategoryId): number {
	if (!to) return 0;
	const edited: CatRule[] = [...rules.filter((r) => r.keyword !== from && r.keyword !== to), { keyword: to, categoryId, createdAt: 0 }];
	let n = 0;
	for (const tx of txs) if (!overrides[txKey(tx)] && ruleFor(tx, edited)?.keyword === to) n++;
	return n;
}

/** An operation is an odd one out beyond this many times the median amount of the change, and at least this many euros above it. */
const OUTLIER_RATIO = 2.5;
const OUTLIER_GAP = 30;

/** Operations whose amount is far above the others of a rule change (checked off by default). */
export function outliers(ops: readonly Transaction[]): Transaction[] {
	if (ops.length < 4) return [];
	const amounts = ops.map((t) => Math.abs(signedAmount(t))).sort((a, b) => a - b);
	const median = amounts[Math.floor(amounts.length / 2)]!;
	return ops.filter((t) => {
		const a = Math.abs(signedAmount(t));
		return a > median * OUTLIER_RATIO && a - median >= OUTLIER_GAP;
	});
}

/** ISO day 365 days before `today`. */
function yearAgo(today: string): string {
	const d = new Date(`${today}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() - 365);
	return d.toISOString().slice(0, 10);
}

/** Monthly average spending over the last 12 months of the operations given (refunds taken off, like categoryMonthly). */
export function monthlyAverage(ops: readonly Transaction[], today: string): number {
	const from = yearAgo(today);
	return ops.reduce((sum, t) => (t.booking_date >= from && t.booking_date <= today ? sum - signedAmount(t) : sum), 0) / 12;
}

/** Monthly average spending of a category over the last 12 months (refunds taken off). */
export function categoryMonthly(txs: readonly Transaction[], categoryOf: (tx: Transaction) => CategoryId, categoryId: CategoryId, today: string): number {
	const from = yearAgo(today);
	let sum = 0;
	for (const t of txs) if (t.booking_date >= from && t.booking_date <= today && categoryOf(t) === categoryId) sum -= signedAmount(t);
	return Math.max(0, sum) / 12;
}

/** Label groups of a rule change kept whole whose label is more precise than the rule: a rule of their own beats many manual choices. */
export function narrowerRules<G extends { key: string; keys: string[] }>(groups: readonly G[], kept: ReadonlySet<string>, keyword: string): G[] {
	return groups.filter((g) => g.key !== keyword && g.key.length > keyword.length && keyIncludesKeyword(g.key, keyword) && g.keys.every((k) => kept.has(k)));
}
