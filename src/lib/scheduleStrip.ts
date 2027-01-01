import type { BalanceForecast } from './balanceForecast';
import { addDays } from './schedule';

/**
 * Projected balance carried by the day strip of the schedule page (pure, testable): the series of
 * `balanceForecast` cut to the days of the strip, from today to the eve of the next pay (the last
 * day of the strip when no pay falls inside). Nothing is computed here: each value is the end-of-day
 * balance of the forecast, placed on its day. The scale starts at zero (lower when the balance goes
 * below it), so the height of the line reads as the margin left on the account.
 */
export interface StripBalance {
	/** Index, in the strip, of the first day carrying a balance (today). */
	first: number;
	/** Index of the last one: the eve of the next pay, or the last day of the strip. */
	last: number;
	/** End-of-day balance of each day of the strip, null outside `first`…`last`. */
	values: (number | null)[];
	/** Balance before anything moves today. */
	start: number;
	/** Bottom of the scale: zero, or the lowest balance when it goes below zero. */
	floor: number;
	/** Top of the scale: the highest balance of the span. */
	ceil: number;
	/** Step line in a box `days` wide and 1 high (y downwards), each day's step at the centre of its column. */
	path: string;
	/** Height of the zero line (0 at the bottom, 1 at the top) when the balance goes below zero. */
	zero: number | null;
}

type ForecastSeries = Pick<BalanceForecast, 'from' | 'balance' | 'days' | 'payDates'>;

const r4 = (n: number) => Math.round(n * 10_000) / 10_000;

/** Height of a balance on the scale of a strip line: 0 at the bottom, 1 at the top. */
export function stripLevel(line: Pick<StripBalance, 'floor' | 'ceil'>, value: number): number {
	return r4((value - line.floor) / (line.ceil - line.floor || 1));
}

/** The forecast placed on the days of a strip (`dates`, consecutive days), null when today is not one of them. */
export function stripBalance(dates: readonly string[], forecast: ForecastSeries): StripBalance | null {
	const first = dates.indexOf(forecast.from);
	if (first < 0) return null;
	const byDate = new Map(forecast.days.map((d) => [d.date, d.balance]));
	const nextPay = forecast.payDates.find((d) => d > forecast.from);
	const until = nextPay ? addDays(nextPay, -1) : dates[dates.length - 1]!;
	const values: (number | null)[] = dates.map(() => null);
	let last = first - 1;
	for (let k = first; k < dates.length && dates[k]! <= until; k++) {
		const balance = byDate.get(dates[k]!);
		if (balance === undefined) break;
		values[k] = balance;
		last = k;
	}
	if (last < first) return null;
	const span = values.slice(first, last + 1) as number[];
	const floor = Math.min(0, forecast.balance, ...span);
	const ceil = Math.max(forecast.balance, ...span, floor + 1);
	const scale = { floor, ceil };
	const y = (v: number) => r4(1 - stripLevel(scale, v));
	let path = `M${first},${y(forecast.balance)}`;
	for (let k = first; k <= last; k++) path += ` H${k + 0.5} V${y(values[k]!)}`;
	path += ` H${last + 1}`;
	return { first, last, values, start: forecast.balance, floor, ceil, path, zero: floor < 0 ? stripLevel(scale, 0) : null };
}
