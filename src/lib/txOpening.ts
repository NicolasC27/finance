/**
 * Period the Transactions page opens on (pure): the running month by default, the last period used,
 * or the whole history. A fresh arrival applies it; Back, Forward, a reload and a filter asked by
 * another page keep what they bring.
 */

export type TxOpening = 'month' | 'last' | 'all';

export const TX_OPENING_KEY = 'budget:tx-opening';
export const TX_LAST_PERIOD_KEY = 'budget:tx-last-period';
export const DEFAULT_TX_OPENING: TxOpening = 'month';

export const TX_OPENINGS: readonly { id: TxOpening; label: string; hint: string }[] = [
	{ id: 'month', label: 'Mois en cours', hint: 'Le mois en cours, ou le dernier mois qui a des opérations' },
	{ id: 'last', label: 'Dernière période', hint: 'La période que tu regardais en quittant la page' },
	{ id: 'all', label: 'Tout', hint: 'Toutes les dates' }
];

export function parseTxOpening(raw: unknown): TxOpening {
	return raw === 'month' || raw === 'last' || raw === 'all' ? raw : DEFAULT_TX_OPENING;
}

/** A stored period: two ISO days or empty strings, null when unreadable. */
export function parseLastPeriod(raw: unknown): { from: string; to: string } | null {
	if (!raw || typeof raw !== 'object') return null;
	const { from, to } = raw as { from?: unknown; to?: unknown };
	const day = (v: unknown): v is string => typeof v === 'string' && (v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v));
	return day(from) && day(to) ? { from, to } : null;
}

/**
 * Month to open on: the running one when it has operations, else the latest month with operations
 * that is not in the future, else the latest one. Null without any month.
 */
export function openingMonth(months: readonly string[], current: string): string | null {
	if (months.length === 0) return null;
	if (months.includes(current)) return current;
	const past = months.filter((m) => m <= current);
	return past.at(-1) ?? months.at(-1) ?? null;
}
