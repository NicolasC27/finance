import type { Transaction } from './types';
import { periodEnded, periodStartsAfter } from './period';
import { lastFlowDate, monthCutoffDay, STALE_AFTER_DAYS } from './totals';
import { daysBetween } from './schedule';

/**
 * Freshness of the bank data (pure): the date of the last bank operation, whether it is old, and
 * the state of a month against it (closed on the calendar, partial when the data stops before its
 * end). Shared by Accueil, Budget, Analyse and Portage so every page says the same thing.
 */

export { STALE_AFTER_DAYS };

export interface Freshness {
	/** Last bank operation ('YYYY-MM-DD'). */
	lastIso: string;
	/** Whole days from that operation to today. */
	ageDays: number;
	/** Older than STALE_AFTER_DAYS: the pages show « relevé au JJ/MM ». */
	stale: boolean;
}

/** Date of the last bank operation of the budget scope ('' without data); computed entries are not bank data. */
export function lastBankDate(txs: Transaction[]): string {
	return lastFlowDate(txs);
}

/** Freshness of the data whose last operation is `lastIso`, null without data. */
export function dataFreshness(lastIso: string, todayIso: string): Freshness | null {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(lastIso)) return null;
	const ageDays = Math.max(0, daysBetween(lastIso, todayIso));
	return { lastIso, ageDays, stale: ageDays > STALE_AFTER_DAYS };
}

/** 'YYYY-MM-DD' → 'JJ/MM'. */
export function dayMonth(iso: string): string {
	return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

/** A calendar month that is over (before today's month). */
export function isMonthClosed(monthKey: string, todayIso: string): boolean {
	return periodEnded(monthKey, todayIso);
}

/**
 * Month whose data does not cover it to the end: the running month, a month whose import stops
 * early, or any month after the last bank operation's (no statement for it at all).
 */
export function isPartialMonth(monthKey: string, lastIso: string, todayIso: string): boolean {
	if (/^\d{4}-\d{2}-\d{2}$/.test(lastIso) && periodStartsAfter(monthKey, lastIso)) return true;
	return monthCutoffDay(monthKey, lastIso, todayIso) !== null;
}

/** Indexes of the partial months of a list of 'YYYY-MM' keys (drawn apart, kept out of averages). */
export function partialMonthIndexes(months: readonly string[], lastIso: string, todayIso: string): number[] {
	return months.flatMap((m, i) => (isPartialMonth(m, lastIso, todayIso) ? [i] : []));
}

/** A day of a month already gone by but after the last bank operation: « pas encore de relevé ». */
export function isAwaitingStatement(dayIso: string, lastIso: string, todayIso: string): boolean {
	return lastIso !== '' && dayIso > lastIso && dayIso <= todayIso;
}

/** Average of `values` over the `kept` indexes (the complete months), 0 when none is kept. */
export function meanOver(values: readonly number[], kept: readonly number[]): number {
	if (kept.length === 0) return 0;
	return Math.round((kept.reduce((s, i) => s + (values[i] ?? 0), 0) / kept.length) * 100) / 100;
}

/** Tooltip of the freshness chip: the day of the last operation and its age. */
export function freshnessTitle(f: Freshness): string {
	const day = new Date(`${f.lastIso}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
	return `Dernière opération bancaire : ${day}, il y a ${f.ageDays} jour${f.ageDays > 1 ? 's' : ''}. Importer un relevé`;
}
