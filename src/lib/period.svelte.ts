import { normalizeLabel } from './forecast';
import { mainIncome } from './payday';
import { nextPeriodKey, periodBounds, periodKeyOf as keyOf, periodRange, periodsEndingAt, prevPeriodKey, usualPayDay, type PayAnchor, type PeriodMode } from './period';
import { persistJson } from './storage';
import { getRecurring } from './schedule.svelte';
import { isBudgetFlow } from './totals';
import { getBudgetTransactions } from './transfers.svelte';
import { signedAmount } from './data';
import { undoable } from './undo.svelte';

/**
 * Budget period setting (« Mes mois vont de paie à paie »): the mode and the manual pay day, and
 * the reactive anchor read from the data (the pay « Avant la paie » already uses, its dates seen on
 * the statements). Every page that takes a month asks here which period a day belongs to.
 */

export const PERIOD_KEY = 'budget:period';

export interface PeriodPrefs {
	mode: PeriodMode;
	/** Pay day typed by hand (1–31), used when no pay is detected. */
	day: number;
}

const DEFAULT_PREFS: PeriodPrefs = { mode: 'calendar', day: 28 };

const canStore = typeof localStorage !== 'undefined';

function loadPrefs(): PeriodPrefs {
	if (!canStore) return { ...DEFAULT_PREFS };
	try {
		const raw = localStorage.getItem(PERIOD_KEY);
		if (!raw) return { ...DEFAULT_PREFS };
		const p = JSON.parse(raw) as Partial<PeriodPrefs>;
		const day = Number(p.day);
		return { mode: p.mode === 'payday' ? 'payday' : 'calendar', day: Number.isInteger(day) && day >= 1 && day <= 31 ? day : DEFAULT_PREFS.day };
	} catch {
		return { ...DEFAULT_PREFS };
	}
}

export const periodPrefs = $state<PeriodPrefs>(loadPrefs());

undoable(PERIOD_KEY, () => Object.assign(periodPrefs, loadPrefs()));

function save(): void {
	if (canStore) persistJson(PERIOD_KEY, { mode: periodPrefs.mode, day: periodPrefs.day });
}

export function setPeriodMode(mode: PeriodMode): void {
	periodPrefs.mode = mode;
	save();
}

export function setPayDay(day: number): void {
	if (!Number.isInteger(day) || day < 1 || day > 31) return;
	periodPrefs.day = day;
	save();
}

/** The pay « Avant la paie » counts on (null when no regular monthly income is detected). */
const pay = $derived(mainIncome(getRecurring()));

/** Dates of that pay on the statements, ascending. */
const payDates = $derived.by(() => {
	if (!pay) return [] as string[];
	const dates: string[] = [];
	for (const tx of getBudgetTransactions()) {
		if (!isBudgetFlow(tx) || signedAmount(tx) <= 0 || normalizeLabel(tx) !== pay.key) continue;
		dates.push(tx.booking_date);
	}
	return [...new Set(dates)].sort();
});

/** Detected pay: its usual day and label, null when the manual day is the only anchor. */
export function detectedPay(): { day: number; label: string } | null {
	if (!pay) return null;
	return { day: usualPayDay(payDates) ?? Number(pay.nextDate.slice(8, 10)), label: pay.label };
}

const anchor = $derived.by((): PayAnchor => {
	const detected = detectedPay();
	return detected ? { day: detected.day, dates: payDates } : { day: periodPrefs.day };
});

export function getPeriodMode(): PeriodMode {
	return periodPrefs.mode;
}

export function getPayAnchor(): PayAnchor {
	return anchor;
}

/** The budget runs from pay to pay. */
export function isPayPeriods(): boolean {
	return periodPrefs.mode === 'payday';
}

/** Key of the period holding `iso` under the current setting ('YYYY-MM' in calendar mode). */
export function periodKeyOf(iso: string): string {
	return keyOf(iso, periodPrefs.mode, anchor);
}

/** First and last day of a period key. */
export function periodBoundsOf(key: string): [string, string] {
	return periodBounds(key) ?? [`${key}-01`, `${key}-01`];
}

export function prevPeriodKeyOf(key: string): string {
	return prevPeriodKey(key, periodPrefs.mode, anchor);
}

export function nextPeriodKeyOf(key: string): string {
	return nextPeriodKey(key, periodPrefs.mode, anchor);
}

/** Contiguous period keys from `first` to `last`. */
export function periodRangeOf(first: string, last: string): string[] {
	return periodRange(first, last, periodPrefs.mode, anchor);
}

/** The `n` periods ending with `key`. */
export function periodsEndingAtOf(key: string, n: number): string[] {
	return periodsEndingAt(key, n, periodPrefs.mode, anchor);
}

/** The previous periods of `key`, most recent first. */
export function prevPeriodKeysOf(key: string, n: number): string[] {
	return periodsEndingAtOf(key, n + 1).slice(0, n).reverse();
}
