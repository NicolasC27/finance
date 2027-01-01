import type { NextPay } from './payday';
import { addDays, addMonths, daysBetween, isAwaited, isDoubtful, type ScheduleItem } from './schedule';

/**
 * Projected balance day by day (pure, testable): the current balance of the current accounts, the
 * reliable scheduled debits (a late one leaves today) and credits (kind `income`, a refund), the expected pay repeated month after month
 * and, on request, the average daily spending of the variable envelopes. Answers « will I make it
 * to the pay day » with the low point of the series and what hits each day. Same rules as
 * `beforePay` (payday.ts): a debit below the reliability bar is listed apart, never counted.
 */

/** Scheduled deadline, as `getSchedule()` or `getOverdue()` gives it. */
export type ForecastSource = Pick<ScheduleItem, 'id' | 'date' | 'label' | 'amount' | 'confidence' | 'overdue' | 'sensitive'> & Partial<Pick<ScheduleItem, 'done'>> & Partial<Pick<ScheduleItem, 'kind'>>;

export interface ForecastHit {
	id: string;
	/** Day the money moves (today for a late debit). */
	date: string;
	label: string;
	/** Signed: negative leaves the account, positive lands on it. */
	amount: number;
	/** Due date gone by, not on the statements yet: leaves today. */
	late?: boolean;
	/** Amount masked in privacy mode (loans). */
	sensitive?: boolean;
	/** Expected pay. */
	pay?: boolean;
}

export interface ForecastDay {
	date: string;
	/** Balance at the end of the day. */
	balance: number;
	hits: ForecastHit[];
}

export interface ForecastPoint {
	date: string;
	balance: number;
}

export interface BalanceForecast {
	from: string;
	to: string;
	/** Starting balance (today, before anything moves). */
	balance: number;
	days: ForecastDay[];
	/** Lowest balance of the horizon, the earliest day on a tie. */
	low: ForecastPoint;
	/** Pay days inside the horizon. */
	payDates: string[];
	/** Balance on the eve of the first pay (what the debits leave before it lands), null without a pay to come. */
	beforePay: ForecastPoint | null;
	/** Spending taken off each day after today (0 when not asked). */
	dailySpend: number;
	/** Debits left out: date or amount below the reliability bar. */
	doubtful: ForecastHit[];
}

export interface ForecastInput {
	balance: number;
	today: string;
	schedule: readonly ForecastSource[];
	pay: NextPay | null;
	/** Every pay to come with its own date and amount (the schedule's); without it the first pay repeats month after month. */
	pays?: readonly NextPay[];
	/** Average daily spending of the variable envelopes, taken off every day after today. */
	dailySpend?: number;
	/** Last day of the series (default: `forecastHorizon`). */
	to?: string;
}

/** Days shown after the first pay: the next cycle starts in view. */
export const FORECAST_AFTER_PAY_DAYS = 30;
export const FORECAST_MIN_DAYS = 30;
export const FORECAST_MAX_DAYS = 92;

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Last day of the series: the first pay plus a month, 30 days at least, 92 at most. */
export function forecastHorizon(today: string, pay: NextPay | null): string {
	const wanted = pay ? addDays(pay.date, FORECAST_AFTER_PAY_DAYS) : addDays(today, FORECAST_MIN_DAYS);
	const min = addDays(today, FORECAST_MIN_DAYS);
	const max = addDays(today, FORECAST_MAX_DAYS);
	return wanted < min ? min : wanted > max ? max : wanted;
}

/** Pay days from the next expected pay, month after month, up to `to`. */
export function payDatesUntil(pay: NextPay | null, today: string, to: string): string[] {
	if (!pay) return [];
	const dates: string[] = [];
	for (let k = 0; k < 6; k++) {
		const date = addMonths(pay.date, k);
		if (date > to) break;
		if (date >= today) dates.push(date);
	}
	return dates;
}

/** The series, day by day from today to the horizon. */
export function balanceForecast(input: ForecastInput): BalanceForecast {
	const { today, pay } = input;
	const to = input.to ?? forecastHorizon(today, pay);
	const dailySpend = Math.max(0, r2(input.dailySpend ?? 0));
	const byDay = new Map<string, ForecastHit[]>();
	const doubtful: ForecastHit[] = [];
	const ids = new Set<string>();
	const add = (hit: ForecastHit) => byDay.set(hit.date, [...(byDay.get(hit.date) ?? []), hit]);
	for (const item of input.schedule) {
		const awaited = isAwaited(item, today);
		if (item.amount === undefined || item.amount <= 0 || ids.has(item.id) || item.date > to || (item.date < today && !item.overdue && !awaited)) continue;
		ids.add(item.id);
		const hit: ForecastHit = { id: item.id, date: item.overdue || awaited ? today : item.date, label: item.label, amount: item.kind === 'income' ? r2(item.amount) : -r2(item.amount), ...(item.overdue ? { late: true } : {}), ...(item.sensitive ? { sensitive: true } : {}) };
		if (isDoubtful(item)) doubtful.push(hit);
		else add(hit);
	}
	const pays = input.pays ? input.pays.filter((p) => p.date >= today && p.date <= to) : payDatesUntil(pay, today, to).map((date) => ({ ...pay!, date }));
	const payDates = pays.map((p) => p.date);
	for (const p of pays) add({ id: `pay:${p.date}`, date: p.date, label: p.label, amount: r2(p.amount), pay: true });
	const days: ForecastDay[] = [];
	let balance = r2(input.balance);
	let low: ForecastPoint = { date: today, balance };
	const length = daysBetween(today, to) + 1;
	for (let k = 0; k < length; k++) {
		const date = addDays(today, k);
		const hits = (byDay.get(date) ?? []).sort((a, b) => a.amount - b.amount);
		const moved = hits.reduce((s, h) => s + h.amount, 0) - (k > 0 ? dailySpend : 0);
		balance = r2(balance + moved);
		days.push({ date, balance, hits });
		if (balance < low.balance) low = { date, balance };
	}
	const firstPay = payDates[0];
	const eve = firstPay && firstPay > today ? days[daysBetween(today, firstPay) - 1] : undefined;
	return { from: today, to, balance: r2(input.balance), days, low, payDates, beforePay: eve ? { date: eve.date, balance: eve.balance } : null, dailySpend, doubtful };
}

/** Days of the series that carry a move, in date order (markers of a chart). */
export function forecastHitDays(forecast: Pick<BalanceForecast, 'days'>): ForecastDay[] {
	return forecast.days.filter((d) => d.hits.length > 0);
}

/** Debits of the series up to a day (both included), the late ones first: reconciles with `beforePay`. */
export function forecastDebitsUntil(forecast: Pick<BalanceForecast, 'days'>, date: string): ForecastHit[] {
	return forecast.days
		.filter((d) => d.date <= date)
		.flatMap((d) => d.hits.filter((h) => !h.pay))
		.sort((a, b) => Number(!!b.late) - Number(!!a.late) || a.date.localeCompare(b.date) || a.amount - b.amount);
}

/** Total of the debits (positive €) of the series up to a day. */
export function forecastDebitTotal(forecast: Pick<BalanceForecast, 'days'>, date: string): number {
	return r2(forecastDebitsUntil(forecast, date).reduce((s, h) => s - h.amount, 0));
}
