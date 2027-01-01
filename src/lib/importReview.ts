import type { Transaction } from './types';
import { signedAmount } from './data';
import { merchantKey } from './merchant';
import { median } from './forecast';
import { daysBetween } from './schedule';

/**
 * Import review (pure module): the new operations of a file, each with what deserves a look before
 * it is accepted — a possible duplicate (same amount within three days, any account: a file read
 * under another account name) of an operation already there under another label, a
 * merchant never seen, an amount far from the merchant's usual one, nothing to categorise it.
 */

export type ReviewFlag = 'duplicate' | 'in-file' | 'unusual' | 'new-merchant' | 'uncategorized';

export interface ReviewLine {
	tx: Transaction;
	key: string;
	flags: ReviewFlag[];
	/** Operation already there that looks like the same one (flag 'duplicate'). */
	twin: Transaction | null;
	/** Usual amount at this merchant (flag 'unusual'). */
	usual: number | null;
}

export const FLAG_LABELS: Record<ReviewFlag, string> = {
	duplicate: 'doublon possible',
	'in-file': 'deux fois dans le fichier',
	'new-merchant': 'nouveau commerçant',
	unusual: 'montant inhabituel',
	uncategorized: 'à trier'
};

export const FLAG_PLURALS: Record<ReviewFlag, string> = {
	duplicate: 'doublons possibles',
	'in-file': 'deux fois dans le fichier',
	'new-merchant': 'nouveaux commerçants',
	unusual: 'montants inhabituels',
	uncategorized: 'à trier'
};

/** Short form shown on a row. */
export const FLAG_SHORT: Record<ReviewFlag, string> = {
	duplicate: 'doublon ?',
	'in-file': '×2 fichier',
	unusual: 'inhabituel',
	'new-merchant': 'nouveau',
	uncategorized: 'à trier'
};

/** Flags that call for a look before importing (the others only inform). */
export const ALERT_FLAGS: ReadonlySet<ReviewFlag> = new Set(['duplicate', 'in-file', 'unusual']);

/** Days apart two bookings of the same movement may be (card date vs booking date, other export). */
const TWIN_DAYS = 3;
/** An amount is unusual beyond twice the merchant's median, and at least this many euros away from it. */
const UNUSUAL_GAP = 20;
const UNUSUAL_HISTORY = 3;

const cents = (tx: Transaction) => Math.round(signedAmount(tx) * 100);

/**
 * Review lines of the new operations `fresh` against the operations already there. `keyOf` gives
 * the key of an operation, `uncategorized` says whether nothing would categorise it.
 */
export function reviewLines(
	fresh: readonly Transaction[],
	existing: readonly Transaction[],
	keyOf: (tx: Transaction) => string,
	uncategorized: (tx: Transaction) => boolean
): ReviewLine[] {
	const byAmount = new Map<string, Transaction[]>();
	const history = new Map<string, number[]>();
	for (const tx of existing) {
		if (tx.source === 'manual') continue;
		const a = String(cents(tx));
		const list = byAmount.get(a);
		if (list) list.push(tx);
		else byAmount.set(a, [tx]);
		const m = merchantKey(tx.remittance_information);
		if (!m) continue;
		const h = history.get(m);
		if (h) h.push(Math.abs(signedAmount(tx)));
		else history.set(m, [Math.abs(signedAmount(tx))]);
	}
	const inFile = new Map<string, number>();
	const sameLine = (tx: Transaction) => `${tx.booking_date}|${cents(tx)}|${tx.remittance_information.join(' ')}`;
	for (const tx of fresh) inFile.set(sameLine(tx), (inFile.get(sameLine(tx)) ?? 0) + 1);
	return fresh.map((tx) => {
		const key = keyOf(tx);
		const flags: ReviewFlag[] = [];
		if ((inFile.get(sameLine(tx)) ?? 0) > 1) flags.push('in-file');
		const text = tx.remittance_information.join(' ');
		const twin = (byAmount.get(String(cents(tx))) ?? []).find((o) => Math.abs(daysBetween(o.booking_date.slice(0, 10), tx.booking_date.slice(0, 10))) <= TWIN_DAYS && o.remittance_information.join(' ') !== text) ?? null;
		if (twin) flags.unshift('duplicate');
		const m = merchantKey(tx.remittance_information);
		const past = m ? history.get(m) : undefined;
		let usual: number | null = null;
		if (m && !past) flags.push('new-merchant');
		if (past && past.length >= UNUSUAL_HISTORY) {
			const med = median(past);
			const amount = Math.abs(signedAmount(tx));
			if (amount > med * 2 && amount - med >= UNUSUAL_GAP) {
				flags.push('unusual');
				usual = Math.round(med * 100) / 100;
			}
		}
		if (uncategorized(tx)) flags.push('uncategorized');
		return { tx, key, flags, twin, usual };
	});
}

/** Below this amount two lookalike operations are common (two coffees): a possible duplicate stays checked. */
const TWIN_UNCHECKED_FROM = 10;

/** Lines unchecked when the dialog opens: the possible duplicates of 10 € or more on the same account. */
export function initiallyRefused(lines: readonly ReviewLine[]): Set<string> {
	return new Set(
		lines.filter((l) => l.twin && (l.twin.account ?? '') === (l.tx.account ?? '') && Math.abs(signedAmount(l.tx)) >= TWIN_UNCHECKED_FROM).map((l) => l.key)
	);
}
