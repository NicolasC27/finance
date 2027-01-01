import type { Transaction } from './types';
import { signedAmount } from './data';

/**
 * Month strip data (pure module): one bar per month between two months, empty ones included, with
 * the amount and the operations of each.
 */

/** One coloured slice of a month's bar: what it stands for (a category), its colour and its amount in the month. */
export interface StripPart {
	id: string;
	label: string;
	color: string;
	amount: number;
}

export interface StripBar {
	month: string;
	total: number;
	count: number;
	state: 'on' | 'off' | 'partial';
	/** The bar split by category, bottom first; what they leave of `total` is drawn neutral above them. */
	parts?: StripPart[];
	/** Extra words for the tooltip (« 2 gardées »). */
	note?: string;
	/** Comparison value drawn as a tick across the bar (same month a year before), on lit bars only. */
	ghost?: number;
	/** Small mark under the month: something checked fine or to look at. */
	dot?: 'ok' | 'warn';
	/** The month holds the peak of the period: a ⚡ under its bar, in place of the dot. */
	peak?: boolean;
}

/** Months from `first` to `last` included ('YYYY-MM'), at most `cap` (the latest kept). */
export function monthSpan(first: string, last: string, cap = 120): string[] {
	const out: string[] = [];
	let [y, m] = first.split('-').map(Number) as [number, number];
	while (out.length < 1000) {
		const month = `${y}-${String(m).padStart(2, '0')}`;
		out.push(month);
		if (month >= last) break;
		m++;
		if (m > 12) {
			m = 1;
			y++;
		}
	}
	return out.slice(-cap);
}

/** Operations by month over the span of `ops` (absolute amounts summed), oldest first; `period` buckets by pay period instead. */
export function monthBuckets(ops: readonly Transaction[], cap = 120, period?: { keyOf: (iso: string) => string; range: (first: string, last: string) => string[] }): { month: string; total: number; ops: Transaction[] }[] {
	if (!ops.length) return [];
	const keyOf = period?.keyOf ?? ((iso: string) => iso.slice(0, 7));
	const months = ops.map((t) => keyOf(t.booking_date)).sort();
	const by = new Map<string, Transaction[]>();
	for (const t of ops) {
		const m = keyOf(t.booking_date);
		const list = by.get(m);
		if (list) list.push(t);
		else by.set(m, [t]);
	}
	const span = period ? period.range(months[0]!, months.at(-1)!).slice(-cap) : monthSpan(months[0]!, months.at(-1)!, cap);
	return span.map((month) => {
		const list = by.get(month) ?? [];
		return { month, ops: list, total: list.reduce((s, t) => s + Math.abs(signedAmount(t)), 0) };
	});
}

/**
 * Splits each month's bar by key (a category): the `cap` largest keys of a month are kept, listed in
 * the order of the whole span's ranking, so a key sits at the same level in every month where it
 * shows; the rest of the month is left out (drawn neutral). `sums[i]` holds month i's amounts by
 * key; an amount at or under zero is never kept.
 */
export function stackTop<K extends string>(sums: readonly ReadonlyMap<K, number>[], cap = 3): { id: K; amount: number }[][] {
	const overall = new Map<K, number>();
	for (const month of sums) for (const [id, amount] of month) overall.set(id, (overall.get(id) ?? 0) + amount);
	const rank = new Map([...overall].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([id], i) => [id, i]));
	const rankOf = (id: K) => rank.get(id) ?? 0;
	return sums.map((month) =>
		[...month]
			.filter(([, amount]) => amount > 0)
			.sort((a, b) => b[1] - a[1] || rankOf(a[0]) - rankOf(b[0]))
			.slice(0, cap)
			.sort((a, b) => rankOf(a[0]) - rankOf(b[0]))
			.map(([id, amount]) => ({ id, amount }))
	);
}
