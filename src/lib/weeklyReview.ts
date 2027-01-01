import { isPending, spendAmount } from './data';
import { median } from './forecast';
import type { CategoryId, Transaction } from './types';

/**
 * « Revue de la semaine » (#320), pure: the last 7 days against the usual week (median of the 8
 * weeks before), the biggest spend, the category that moved the most against its usual week. The
 * week ends today (the review opens on Sunday, the week is the one ending).
 */

export interface WeekSpend {
	from: string;
	to: string;
	total: number;
	/** Median of the 8 previous weeks (0 without history). */
	usual: number;
	biggest: { tx: Transaction; amount: number } | null;
	/** Category spending the most above its usual week (null when none is above). */
	drift: { id: CategoryId; amount: number; usual: number } | null;
	/** Days of the week with their spending, oldest first (7 values). */
	days: { date: string; amount: number }[];
}

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const at = (d: string) => Date.parse(`${d}T12:00:00Z`);
const round = (n: number) => Math.round(n * 100) / 100;

export function weekSpend(txs: readonly Transaction[], catOf: (tx: Transaction) => CategoryId, today: string, weeksBack = 8): WeekSpend {
	const end = at(today);
	const weekOf = (d: string) => Math.floor((end - at(d)) / (7 * DAY));
	const perWeek = Array.from({ length: weeksBack + 1 }, () => ({ total: 0, byCat: new Map<CategoryId, number>() }));
	const days = Array.from({ length: 7 }, (_, i) => ({ date: iso(end - (6 - i) * DAY), amount: 0 }));
	let biggest: WeekSpend['biggest'] = null;
	for (const tx of txs) {
		if (isPending(tx) || !tx.booking_date || tx.booking_date > today) continue;
		const w = weekOf(tx.booking_date);
		if (w < 0 || w > weeksBack) continue;
		const cat = catOf(tx);
		const amount = spendAmount(tx, cat);
		if (amount === null || amount === 0) continue;
		const bucket = perWeek[w]!;
		bucket.total += amount;
		bucket.byCat.set(cat, (bucket.byCat.get(cat) ?? 0) + amount);
		if (w === 0) {
			const d = days.find((x) => x.date === tx.booking_date);
			if (d) d.amount = round(d.amount + amount);
			if (amount > 0 && (!biggest || amount > biggest.amount)) biggest = { tx, amount: round(amount) };
		}
	}
	/** The previous weeks since the oldest one with spending: a week without any spending counts as 0, the weeks before the history began do not count. */
	const oldest = perWeek.findLastIndex((w, i) => i > 0 && w.total !== 0);
	const previous = oldest > 0 ? perWeek.slice(1, oldest + 1) : [];
	let drift: WeekSpend['drift'] = null;
	for (const [id, amount] of perWeek[0]!.byCat) {
		const usual = median(previous.map((w) => Math.max(0, w.byCat.get(id) ?? 0)));
		const gap = amount - usual;
		if (gap > 0 && amount >= 20 && (!drift || gap > drift.amount - drift.usual)) drift = { id, amount: round(amount), usual: round(usual) };
	}
	return { from: iso(end - 6 * DAY), to: today, total: round(perWeek[0]!.total), usual: round(median(previous.map((w) => w.total))), biggest, drift, days };
}

/** Week key (the Sunday it ends on, or the coming Sunday): the review is offered once per week. */
export function reviewWeek(today: string): string {
	const d = new Date(`${today}T12:00:00Z`);
	const toSunday = (7 - d.getUTCDay()) % 7;
	return iso(d.getTime() + toSunday * DAY);
}
