import type { RecurringItem } from './forecast';
import { addMonths, daysBetween, isAwaited, isDoubtful, type ScheduleItem } from './schedule';

/**
 * « Avant la paie » (pure, testable): the next expected pay, read from the recurring income, and
 * what the scheduled debits leave on the current account until that day. Reliable inputs only:
 * the declared balance and the schedule; no average spending, no extrapolation.
 */

/** Recurring income line, as `getRecurring()` gives it. */
export type IncomeSource = Pick<RecurringItem, 'kind' | 'categoryId' | 'active' | 'confidence' | 'cadence' | 'amount' | 'nextDate' | 'label'>;

/** Scheduled debit, as `getSchedule()` or `getOverdue()` gives it. */
export type DebitSource = Pick<ScheduleItem, 'id' | 'date' | 'label' | 'amount' | 'confidence' | 'overdue' | 'sensitive'> & Partial<Pick<ScheduleItem, 'done'>>;

export interface NextPay {
	/** Expected day of the pay ('YYYY-MM-DD'). */
	date: string;
	label: string;
	/** Usual net amount (€, positive). */
	amount: number;
}

export interface PayDebit {
	id: string;
	date: string;
	label: string;
	amount: number;
	/** Due date gone by, not on the statements yet: still to leave the account. */
	late?: boolean;
	/** Amount masked in privacy mode (loans). */
	sensitive?: boolean;
}

export interface PayDay {
	date: string;
	total: number;
	debits: PayDebit[];
}

export interface BeforePay {
	from: string;
	pay: NextPay;
	/** Whole days from `from` to the pay day. */
	days: number;
	balance: number;
	/** Reliable debits from `from` to the pay day (both included), late ones first, by date. */
	debits: PayDebit[];
	total: number;
	/** Balance once those debits are gone, on the pay day before the pay. */
	left: number;
	/** Debits too uncertain to be counted (date or amount below the 80 % bar). */
	doubtful: PayDebit[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The pay itself: the largest live monthly income of « revenus » with regular dates (null when none qualifies). */
export function mainIncome<T extends IncomeSource>(recurring: readonly T[]): T | null {
	const pays = recurring.filter((r) => r.kind === 'credit' && r.categoryId === 'revenus' && r.active && r.cadence === 'mensuelle' && r.confidence !== 'faible' && r.amount > 0 && /^\d{4}-\d{2}-\d{2}$/.test(r.nextDate));
	return [...pays].sort((a, b) => b.amount - a.amount)[0] ?? null;
}

/**
 * Next pay: the largest live monthly income of the « revenus » category whose dates are regular
 * (an irregular or stopped one says nothing reliable), moved to the first occurrence on or after
 * `today`. null when none qualifies.
 */
export function nextPayDate(recurring: readonly IncomeSource[], today: string): NextPay | null {
	const main = mainIncome(recurring);
	if (!main) return null;
	let date = main.nextDate;
	for (let k = 1; date < today && k <= 24; k++) date = addMonths(main.nextDate, k);
	return date < today ? null : { date, label: main.label, amount: main.amount };
}

/**
 * What leaves the account from `today` to the pay day, and what the balance keeps by then. A late
 * debit (`overdue`: due date gone by, not on the statements) still has to leave, whatever its date.
 */
/** Schedule kinds that leave the current account (the home ribbon, « avant la paie », the balance strip). */
export const ACCOUNT_DEBIT_KINDS: ReadonlySet<string> = new Set(['debit', 'loan', 'tax', 'car']);

export function beforePay(balance: number, schedule: readonly DebitSource[], today: string, pay: NextPay): BeforePay {
	const debits: PayDebit[] = [];
	const doubtful: PayDebit[] = [];
	const ids = new Set<string>();
	for (const item of schedule) {
		if (item.amount === undefined || item.amount <= 0 || item.date > pay.date || (item.date < today && !item.overdue && !isAwaited(item, today)) || ids.has(item.id)) continue;
		ids.add(item.id);
		const debit: PayDebit = { id: item.id, date: item.date, label: item.label, amount: r2(item.amount), ...(item.overdue ? { late: true } : {}), ...(item.sensitive ? { sensitive: true } : {}) };
		(isDoubtful(item) ? doubtful : debits).push(debit);
	}
	const byDate = (a: PayDebit, b: PayDebit) => a.date.localeCompare(b.date) || b.amount - a.amount;
	debits.sort(byDate);
	doubtful.sort(byDate);
	const total = r2(debits.reduce((s, d) => s + d.amount, 0));
	return { from: today, pay, days: daysBetween(today, pay.date), balance: r2(balance), debits, total, left: r2(balance - total), doubtful };
}

/** Some amount of the list is masked in privacy mode: so is its total. */
export function anySensitive(debits: readonly PayDebit[]): boolean {
	return debits.some((d) => d.sensitive);
}

/** Debits grouped by day (one notch per day on the bar), in date order. */
export function debitsByDay(debits: readonly PayDebit[]): PayDay[] {
	const days = new Map<string, PayDebit[]>();
	for (const d of debits) days.set(d.date, [...(days.get(d.date) ?? []), d]);
	return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, list]) => ({ date, debits: list, total: r2(list.reduce((s, d) => s + d.amount, 0)) }));
}

/** Position of a day on the bar, 0 (today) to 1 (pay day). */
export function dayPosition(plan: Pick<BeforePay, 'from' | 'days'>, date: string): number {
	if (plan.days <= 0) return 1;
	return Math.min(1, Math.max(0, daysBetween(plan.from, date) / plan.days));
}
