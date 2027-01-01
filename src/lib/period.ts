import { formatMonth, formatPayDay, PAY_PERIOD_RE } from './format';

/**
 * Budget period (pure): the calendar month, or the month that runs from one pay to the next
 * (« Mes mois vont de paie à paie »). A period is named by its key, and the key says which it is:
 * `YYYY-MM` for a calendar month (unchanged, nothing stored moves), `YYYY-MM-DD_YYYY-MM-DD` for a
 * pay period (its first and last day). Every helper reads the kind from the key, so the totals,
 * the pace and the freshness rules take either without knowing the setting.
 *
 * Pay period bounds: the pay dates seen in the data are the boundaries inside their span (a month
 * without a pay simply extends the period before it); outside the span the usual day of the month
 * is expected, clamped to the month's length and moved to the Friday before a weekend.
 */

export type PeriodMode = 'calendar' | 'payday';

export interface PayAnchor {
	/** Usual day of the month of the pay (1–31), for the months without an observed pay. */
	day: number;
	/** Observed pay dates (ISO, ascending): the only boundaries between the first and the last. */
	dates?: readonly string[];
}

export interface Period {
	key: string;
	/** First day (ISO). */
	start: string;
	/** Last day (ISO, included). */
	end: string;
	/** « Octobre 2026 » or « Paie du 29 oct. ». */
	label: string;
	/** « oct. 2026 » or « 29 oct. → 28 nov. ». */
	shortLabel: string;
	mode: PeriodMode;
}

const CALENDAR_RE = /^\d{4}-\d{2}$/;
const DAY = 86_400_000;
/** Months walked at most to find a pay boundary (a span of observed pays with no pay at all). */
const MAX_WALK = 36;

const utc = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
const isoOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const pad = (n: number) => String(n).padStart(2, '0');

function addDays(iso: string, n: number): string {
	return isoOf(utc(iso) + n * DAY);
}

function daysBetween(from: string, to: string): number {
	return Math.round((utc(to) - utc(from)) / DAY);
}

function monthDays(monthKey: string): number {
	const [y, m] = monthKey.split('-').map(Number) as [number, number];
	return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function shiftMonth(monthKey: string, delta: number): string {
	const [y, m] = monthKey.split('-').map(Number) as [number, number];
	const total = y * 12 + (m - 1) + delta;
	return `${Math.floor(total / 12)}-${pad((total % 12) + 1)}`;
}

/** The key names a pay period (`start_end`). */
export function isPayPeriodKey(key: string): boolean {
	return PAY_PERIOD_RE.test(key);
}

/** First and last day (ISO, included) of a period key, null for an unreadable key. */
export function periodBounds(key: string): [string, string] | null {
	if (CALENDAR_RE.test(key)) return [`${key}-01`, `${key}-${pad(monthDays(key))}`];
	const m = PAY_PERIOD_RE.exec(key);
	return m ? [m[1]!, m[2]!] : null;
}

/** The day belongs to the period. */
export function inPeriod(key: string, iso: string): boolean {
	if (CALENDAR_RE.test(key)) return iso.slice(0, 7) === key;
	const b = periodBounds(key);
	return b !== null && iso >= b[0] && iso <= b[1];
}

/** Number of days of the period (0 for an unreadable key). */
export function periodDays(key: string): number {
	if (CALENDAR_RE.test(key)) return monthDays(key);
	const b = periodBounds(key);
	return b ? daysBetween(b[0], b[1]) + 1 : 0;
}

/** Rank of the day in its period, from 1 (the day of the month in a calendar month). */
export function periodDayIndex(key: string, iso: string): number {
	if (CALENDAR_RE.test(key)) return Number(iso.slice(8, 10));
	const b = periodBounds(key);
	return b ? daysBetween(b[0], iso) + 1 : 0;
}

/** The period is the one running on `todayIso`. */
export function isCurrentPeriod(key: string, todayIso: string): boolean {
	if (CALENDAR_RE.test(key)) return key === todayIso.slice(0, 7);
	return inPeriod(key, todayIso);
}

/** The period is over on `todayIso` (its last day gone by). */
export function periodEnded(key: string, todayIso: string): boolean {
	if (CALENDAR_RE.test(key)) return key < todayIso.slice(0, 7);
	const b = periodBounds(key);
	return b !== null && b[1] < todayIso;
}

/** The period starts after `iso` (no data can cover it yet). */
export function periodStartsAfter(key: string, iso: string): boolean {
	if (CALENDAR_RE.test(key)) return key > iso.slice(0, 7);
	const b = periodBounds(key);
	return b !== null && b[0] > iso;
}

/**
 * Expected pay day of a calendar month: the usual day clamped to the month, a Saturday or Sunday
 * moved to the Friday before (French payrolls pay ahead of a weekend).
 */
export function payDateIn(monthKey: string, day: number): string {
	const date = `${monthKey}-${pad(Math.min(Math.max(1, Math.round(day)), monthDays(monthKey)))}`;
	const weekday = new Date(utc(date)).getUTCDay();
	if (weekday === 6) return addDays(date, -1);
	if (weekday === 0) return addDays(date, -2);
	return date;
}

const absDays = (a: string, b: string) => Math.abs(daysBetween(a, b));

/**
 * Observed pays by the month they pay (#301): each pay goes to the month whose expected pay day is
 * nearest (a pay moved a few days early, even into the month before, still opens its own month),
 * and a month seen twice keeps the pay nearest its expected day (a bonus or a payback from the same
 * payer mid-month does not start a period).
 */
interface Observed {
	day: number;
	byMonth: Map<string, string>;
	first: string;
	last: string;
}
const NO_DATES: readonly string[] = [];
const observedCache = new WeakMap<readonly string[], Observed>();
function observedPays(anchor: PayAnchor): Observed {
	const dates = anchor.dates ?? NO_DATES;
	const cached = observedCache.get(dates);
	if (cached && cached.day === anchor.day) return cached;
	const out = new Map<string, string>();
	for (const d of dates) {
		const m = d.slice(0, 7);
		const target = [shiftMonth(m, -1), m, shiftMonth(m, 1)].reduce((best, c) => (absDays(d, payDateIn(c, anchor.day)) < absDays(d, payDateIn(best, anchor.day)) ? c : best), m);
		const kept = out.get(target);
		if (!kept || absDays(d, payDateIn(target, anchor.day)) < absDays(kept, payDateIn(target, anchor.day))) out.set(target, d);
	}
	const months = [...out.keys()].sort();
	const v = { day: anchor.day, byMonth: out, first: months[0] ?? '', last: months[months.length - 1] ?? '' };
	observedCache.set(dates, v);
	return v;
}

/**
 * Pay boundary of a month: the observed pay for that month when there is one (it may fall a few
 * days before the month starts), null for a month without pay inside the observed span, the
 * expected day outside it.
 */
export function payBoundary(monthKey: string, anchor: PayAnchor): string | null {
	const seen = observedPays(anchor);
	const own = seen.byMonth.get(monthKey);
	if (own) return own;
	if (seen.first && monthKey >= seen.first && monthKey <= seen.last) return null;
	return payDateIn(monthKey, anchor.day);
}

/** The pay that opens the period of `iso` (the latest pay on or before that day; next month's pay may come early). */
function payStart(iso: string, anchor: PayAnchor): string {
	let month = shiftMonth(iso.slice(0, 7), 1);
	for (let k = 0; k < MAX_WALK; k++) {
		const b = payBoundary(month, anchor);
		if (b !== null && b <= iso) return b;
		month = shiftMonth(month, -1);
	}
	return `${iso.slice(0, 7)}-01`;
}

/** The pay that closes the period opened on `start` (the first pay after it). */
function payAfter(start: string, anchor: PayAnchor): string {
	let month = start.slice(0, 7);
	for (let k = 0; k < MAX_WALK; k++) {
		const b = payBoundary(month, anchor);
		if (b !== null && b > start) return b;
		month = shiftMonth(month, 1);
	}
	return addDays(start, 31);
}

/** Key of the period holding `iso`: the calendar month, or the pay period. */
export function periodKeyOf(iso: string, mode: PeriodMode, anchor: PayAnchor): string {
	if (mode === 'calendar') return iso.slice(0, 7);
	const start = payStart(iso, anchor);
	return `${start}_${addDays(payAfter(start, anchor), -1)}`;
}

/** Labels of a period key. */
export function periodOfKey(key: string): Period {
	const b = periodBounds(key);
	if (!b) return { key, start: '', end: '', label: formatMonth(key), shortLabel: key, mode: 'calendar' };
	if (CALENDAR_RE.test(key)) {
		const label = formatMonth(key);
		return { key, start: b[0], end: b[1], label, shortLabel: label.replace(/^(\p{L}{3})\p{L}*\.?/u, '$1.').toLowerCase(), mode: 'calendar' };
	}
	return { key, start: b[0], end: b[1], label: formatMonth(key), shortLabel: `${formatPayDay(b[0])} → ${formatPayDay(b[1])}`, mode: 'payday' };
}

/** The period of a day. */
export function periodFor(iso: string, mode: PeriodMode, anchor: PayAnchor): Period {
	return periodOfKey(periodKeyOf(iso, mode, anchor));
}

/** Key of the period right after `key`. */
export function nextPeriodKey(key: string, mode: PeriodMode, anchor: PayAnchor): string {
	if (CALENDAR_RE.test(key)) return shiftMonth(key, 1);
	const b = periodBounds(key);
	return b ? periodKeyOf(addDays(b[1], 1), mode, anchor) : key;
}

/** Key of the period right before `key`. */
export function prevPeriodKey(key: string, mode: PeriodMode, anchor: PayAnchor): string {
	if (CALENDAR_RE.test(key)) return shiftMonth(key, -1);
	const b = periodBounds(key);
	return b ? periodKeyOf(addDays(b[0], -1), mode, anchor) : key;
}

/** Contiguous period keys from `first` to `last` included (at most `cap`). */
export function periodRange(first: string, last: string, mode: PeriodMode, anchor: PayAnchor, cap = 1000): string[] {
	const out: string[] = [];
	let key = first;
	while (key <= last && out.length < cap) {
		out.push(key);
		const next = nextPeriodKey(key, mode, anchor);
		if (next <= key) break;
		key = next;
	}
	return out;
}

/** The `n` periods ending with `key` (oldest first). */
export function periodsEndingAt(key: string, n: number, mode: PeriodMode, anchor: PayAnchor): string[] {
	const out = [key];
	while (out.length < n) out.unshift(prevPeriodKey(out[0]!, mode, anchor));
	return out;
}

/** « Paie du 29 oct. 2026 » (headlines); a calendar month reads as formatMonth. */
export function formatPeriodLong(key: string): string {
	const m = PAY_PERIOD_RE.exec(key);
	return m ? `Paie du ${formatPayDay(m[1]!)} ${m[1]!.slice(0, 4)}` : formatMonth(key);
}

/**
 * The period in a sentence: « en octobre » / « depuis la paie du 29 oct. » for a running period,
 * « sur la paie du 29 oct. » once it is over.
 */
export function periodPhrase(key: string, ended: boolean, monthName: (monthKey: string) => string): string {
	const m = PAY_PERIOD_RE.exec(key);
	if (!m) return `en ${monthName(key)}`;
	return `${ended ? 'sur' : 'depuis'} la paie du ${formatPayDay(m[1]!)}`;
}

/** Usual pay day of the month from observed pay dates: the median day (null without dates). */
export function usualPayDay(dates: readonly string[]): number | null {
	if (!dates.length) return null;
	const days = dates.map((d) => Number(d.slice(8, 10))).sort((a, b) => a - b);
	return days[Math.floor((days.length - 1) / 2)]!;
}
