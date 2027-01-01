import { addDays, addMonths, daysBetween, linkyKwh, type NextInvoice, type Reading, type ScheduledPayment, type StoredInvoice } from './linky';

/**
 * What leaves the account next for energy (pure module, testable with tsx): the open electricity
 * invoice (monthly billing on actual use), fixed instalments on their usual day, the instalments
 * printed on the latest gas invoice, and the settlements; plus how a printed schedule was kept.
 */

/** Days the « 30 prochains jours » strip looks ahead. */
export const DEBIT_HORIZON = 30;
/** Fewest read days before an open electricity invoice is carried to its whole period. */
export const INVOICE_MIN_DAYS = 7;

export interface ExpectedDebit {
	energy: 'gas' | 'elec';
	kind: 'invoice' | 'instalment' | 'settlement';
	date: string;
	/** Euros: positive taken, negative refunded. */
	amount: number;
	/** Reckoned from the readings (≈), not printed on an invoice, a schedule or repeated by the bank. */
	estimate: boolean;
}

type Paid = { date: string; amount: number };

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Day of the month an energy is usually debited: the most frequent among its last four positive debits, the latest on a tie; null without any. */
export function usualDebitDay(debits: readonly Paid[]): number | null {
	const days = debits
		.filter((d) => d.amount > 0)
		.sort((a, b) => a.date.localeCompare(b.date))
		.slice(-4)
		.map((d) => Number(d.date.slice(8, 10)));
	let best: number | null = null;
	let count = 0;
	for (const d of [...days].reverse()) {
		const n = days.filter((x) => x === d).length;
		if (n > count) {
			best = d;
			count = n;
		}
	}
	return best;
}

/** ISO day `day` of `month` (YYYY-MM), clamped to the month's last day. */
export function dayOfMonth(month: string, day: number): string {
	const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
	return `${month}-${String(Math.min(Math.max(1, day), last)).padStart(2, '0')}`;
}

/** Calendar month of a debit, the default billing month. */
const ownMonth = (d: Paid) => d.date.slice(0, 7);

/** A debit of `amount` (within a euro) already counted for that billing month (`monthOf`, e.g. monthOfDebit: a debit slipped into the next month's first days counts for its own). */
const paidIn = <T extends Paid>(month: string, amount: number, paid: readonly T[], monthOf: (d: T) => string) => paid.some((d) => monthOf(d) === month && Math.abs(d.amount - amount) <= 1);

/** A fixed monthly instalment on its usual `day` over the `horizon` days from `today` (included), the billing months already paid left out. */
export function instalmentDebits<T extends Paid>(energy: 'gas' | 'elec', amount: number, day: number, paid: readonly T[], today: string, horizon = DEBIT_HORIZON, monthOf: (d: T) => string = ownMonth): ExpectedDebit[] {
	const end = addDays(today, horizon);
	const out: ExpectedDebit[] = [];
	for (let k = 0; k <= Math.ceil(horizon / 28); k++) {
		const month = addMonths(`${today.slice(0, 7)}-01`, k).slice(0, 7);
		const date = dayOfMonth(month, day);
		if (date >= today && date <= end && !paidIn(month, amount, paid, monthOf)) out.push({ energy, kind: 'instalment', date, amount, estimate: false });
	}
	return out;
}

/** The instalments of a printed schedule falling within the horizon, on the usual `day`, the billing months (`monthOf`) already paid left out. */
export function scheduleDebits<T extends Paid>(energy: 'gas' | 'elec', schedule: readonly ScheduledPayment[], day: number, paid: readonly T[], today: string, horizon = DEBIT_HORIZON, monthOf: (d: T) => string = ownMonth): ExpectedDebit[] {
	const end = addDays(today, horizon);
	return schedule.flatMap((p) => {
		const date = dayOfMonth(p.month, day);
		return date >= today && date <= end && p.amount > 0 && !paidIn(p.month, p.amount, paid, monthOf) ? [{ energy, kind: 'instalment' as const, date, amount: p.amount, estimate: false }] : [];
	});
}

/**
 * Debit of the open electricity invoice (billing on actual use): its whole period at the pace of
 * the read days (as read once the period is over), taken as long after the invoice as the last one
 * was after its own; the invoice on the date printed on the last one, else as long after the
 * period's end. Null under INVOICE_MIN_DAYS read days.
 */
export function invoiceDebit(next: NextInvoice, last: StoredInvoice): ExpectedDebit | null {
	if (!next.issued && next.days < INVOICE_MIN_DAYS) return null;
	const periodDays = daysBetween(next.from, next.periodEnd) + 1;
	const amount = next.issued ? next.amount : round2((next.kwh / next.days) * periodDays * last.kwhPrice + (last.monthly * 12 * periodDays) / 365);
	const issuedOn = next.due ?? addDays(next.periodEnd, Math.max(0, daysBetween(last.to, last.date)));
	const date = addDays(issuedOn, last.debitDate ? Math.max(0, daysBetween(last.date, last.debitDate)) : 0);
	return { energy: 'elec', kind: 'invoice', date, amount, estimate: true };
}

/** How far a debit may fall after its period end plus the usual delay: half a monthly period. */
export const METERED_SLACK = 15;

export interface MeteredBill {
	/** Billing period (both days included). */
	from: string;
	to: string;
	days: number;
	/** Days of the period with a Linky reading. */
	readDays: number;
	/** kWh read so far. */
	kwh: number;
	kwhPrice: number;
	/** Whole period at the pace of the read days × the kWh price + the subscription prorated. */
	amount: number;
}

/**
 * Bill behind a debit expected on `date` under billing on actual use: the last invoice's periods rolled
 * forward (same length in calendar months), the latest whose end plus the last invoice's end → debit delay
 * falls before `date` + METERED_SLACK; its read kWh carried to the whole period at their pace, at the
 * invoice's kWh price and subscription. Null before the period after the last invoice, or under
 * INVOICE_MIN_DAYS read days.
 */
export function meteredBill(readings: readonly Reading[], last: StoredInvoice, date: string): MeteredBill | null {
	const limit = addDays(date, METERED_SLACK - meteredLag(last));
	let k = 0;
	while (k < 36 && addMonths(last.to, (k + 1) * periodMonths(last)) <= limit) k++;
	return k ? periodBill(readings, last, k) : null;
}

/** Calendar months of a billing period: the last invoice's length. */
const periodMonths = (last: StoredInvoice) => Math.max(1, Math.round((daysBetween(last.from, last.to) + 1) / 30.44));

/** Days from a period's end to its debit, as the last invoice took. */
const meteredLag = (last: StoredInvoice) => Math.max(0, daysBetween(last.to, last.debitDate ?? last.date));

/** The `k`-th period after the last invoice, its read kWh carried to its end; null under INVOICE_MIN_DAYS read days. */
function periodBill(readings: readonly Reading[], last: StoredInvoice, k: number): MeteredBill | null {
	const months = periodMonths(last);
	const from = addDays(addMonths(last.to, (k - 1) * months), 1);
	const to = addMonths(last.to, k * months);
	const { kwh, days: readDays } = linkyKwh(readings, from, addDays(to, 1));
	if (readDays < INVOICE_MIN_DAYS) return null;
	const days = daysBetween(from, to) + 1;
	return { from, to, days, readDays, kwh, kwhPrice: last.kwhPrice, amount: round2((kwh / readDays) * days * last.kwhPrice + (last.monthly * 12 * days) / 365) };
}

export interface NextMeteredBill {
	bill: MeteredBill;
	debit: ExpectedDebit;
	/** Bills debited since the last imported invoice: invoices to import. */
	unimported: number;
}

/**
 * Next electricity bill under billing on actual use, whatever the invoices imported: one period per
 * regular debit taken since the last invoice's own (a debit slipped into the next month still pays
 * one period), the next one reckoned from its readings and debited as long after its end as the last
 * invoice was. Null under INVOICE_MIN_DAYS read days.
 */
export function nextMeteredBill(readings: readonly Reading[], last: StoredInvoice, paid: readonly Paid[]): NextMeteredBill | null {
	const since = last.debitDate ?? last.date;
	const unimported = paid.filter((d) => d.amount > 0 && d.date > since).length;
	const bill = periodBill(readings, last, unimported + 1);
	if (!bill) return null;
	return { bill, unimported, debit: { energy: 'elec', kind: 'invoice', date: addDays(bill.to, meteredLag(last)), amount: bill.amount, estimate: true } };
}

/** The debits within the horizon from `today` (included), soonest first, electricity before gas on a same day. */
export function upcoming(list: readonly ExpectedDebit[], today: string, horizon = DEBIT_HORIZON): ExpectedDebit[] {
	const end = addDays(today, horizon);
	return list.filter((d) => d.date >= today && d.date <= end && Math.abs(d.amount) >= 0.5).sort((a, b) => a.date.localeCompare(b.date) || a.energy.localeCompare(b.energy));
}

/**
 * Instalments of a printed schedule checked against the debits (billing month by `monthOf`): paid
 * at that amount (ok), another amount or nothing once its month is over (off); the months to come,
 * and those `keep` leaves out, are not counted.
 */
export function scheduleChecks<T extends Paid>(
	schedule: readonly ScheduledPayment[],
	debits: readonly T[],
	today: string,
	monthOf: (d: T) => string = ownMonth,
	keep: (month: string) => boolean = () => true
): { ok: number; off: number } {
	const current = today.slice(0, 7);
	let ok = 0;
	let off = 0;
	for (const p of schedule) {
		if (!keep(p.month) || p.month > current) continue;
		const taken = debits.filter((d) => d.amount > 0 && monthOf(d) === p.month);
		if (taken.some((d) => Math.abs(d.amount - p.amount) < 0.01)) ok++;
		else if (taken.length || p.month < current) off++;
	}
	return { ok, off };
}
