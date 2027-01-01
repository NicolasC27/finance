import { txKey } from './categories';
import type { Transaction } from './types';

/**
 * Alma payments in several times read from the bank statements (#308). Alma takes each instalment
 * by card, and the bank label names it: « PAIEMENT CB 2207 92200 NEUILLY ALMA MAISONA 3 SU CARTE … »
 * (shop, sometimes the rank of the instalment). The debits of one purchase have the same amount
 * (the first may carry the odd cents) a month apart: they are grouped into one purchase. How many
 * times it is paid in is read from the user once per purchase (never guessed); then the instalments
 * left become planned instalments « Alma · <shop> », replaced by the bank debits as they come.
 */

/** Label of the planned instalments made from the Alma purchases (also what pairs them with the « ALMA » bank debits). */
export const ALMA_PREFIX = 'Alma · ';

/** Counts Alma offers (1 = paid at once, nothing to plan). */
export const ALMA_COUNTS = [1, 2, 3, 4, 10, 12] as const;

/** A purchase whose last debit is older than this is over (an instalment comes every month). */
const ACTIVE_DAYS = 40;
/** Debits of one purchase: about a month apart. */
const GAP_MIN = 20;
const GAP_MAX = 40;
/** Same amount give or take the odd cents the first instalment carries. */
const AMOUNT_TOLERANCE = 0.05;
/** Alma adds its fees to the first instalment: the second may be up to 15 % lower (same shop, or both unnamed). */
const FEES_SHARE = 0.85;

const label = (tx: Transaction) => tx.remittance_information.join(' ');

/** Is this bank operation an Alma debit? */
export const isAlmaDebit = (tx: Transaction): boolean => tx.source !== 'manual' && tx.credit_debit_indicator === 'DBIT' && /\balma\b/i.test(label(tx));

/** Is this a planned instalment made from an Alma purchase (replaced at each refresh)? */
export const isAlmaPlanned = (tx: Transaction): boolean => tx.source === 'manual' && !!tx.instalment && !tx.value_date && (tx.remittance_information[0] ?? '').startsWith(ALMA_PREFIX);

/** A planned Alma instalment already counted (its day came without a bank debit to pair): it stands for a paid one. */
const isAlmaCounted = (tx: Transaction): boolean => tx.source === 'manual' && !!tx.instalment && !!tx.value_date && (tx.remittance_information[0] ?? '').startsWith(ALMA_PREFIX);

const pretty = (s: string) => s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());

/**
 * Shop and rank written after « ALMA » in a card label: « ALMA MAISONA 3 SU » → Maisona, 3;
 * « ALMA DRAPSHOP 4 » → Drapshop, 4; « ALMA CARTE 2345 » → no shop. Also reads « Alma · Maisona ».
 */
export function readAlmaLabel(text: string): { merchant: string; rank: number | null } {
	const m = /\balma\b\s*·?\s*(.*?)\s*(?:\bCARTE\b.*)?$/i.exec(text.replace(/\s+/g, ' ').trim());
	let rest = (m?.[1] ?? '').replace(/\s+-\s*$/, '').replace(/\s*-$/, '').trim();
	let rank: number | null = null;
	const r = /^(.*?)\s+(\d{1,2})(?:\s+S\w*)?$/i.exec(rest);
	if (r && r[1]) {
		rest = r[1];
		rank = Number(r[2]);
	}
	if (/^\d/.test(rest)) rest = '';
	return { merchant: rest ? pretty(rest) : '', rank: rank && rank >= 1 && rank <= 12 ? rank : null };
}

const day = (iso: string) => Date.parse(`${iso}T12:00:00Z`) / 86_400_000;

/** Same day of the month `k` months later (the last day when the month is shorter). */
export function addMonths(iso: string, k: number): string {
	const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
	const last = new Date(Date.UTC(y, m - 1 + k + 1, 0)).getUTCDate();
	const t = new Date(Date.UTC(y, m - 1 + k, Math.min(d, last)));
	return t.toISOString().slice(0, 10);
}

export interface AlmaPayment {
	date: string;
	amount: number;
	/** Rank in the purchase. */
	n: number;
}

export interface AlmaPurchase {
	/** Stable id: first debit's day, amount and account (the shop may show only on a later debit). */
	id: string;
	merchant: string;
	account: string;
	paid: AlmaPayment[];
	/** How many times, from the user (null: not said yet). */
	count: number | null;
	/** Usual instalment (the last one paid). */
	instalment: number;
	/** Still running: last debit within ACTIVE_DAYS and instalments left (or count unknown). */
	active: boolean;
	/** Instalments left, when the count is known. */
	left: { n: number; of: number; date: string; amount: number }[];
}

interface Debit {
	date: string;
	amount: number;
	merchant: string;
	rank: number | null;
	account: string;
}

/**
 * The Alma purchases of the statements: debits of the same shop (or unnamed) and amount, about a
 * month apart, in one purchase. `answers`: purchase id → count said by the user.
 */
export function almaPurchases(txs: readonly Transaction[], answers: Readonly<Record<string, number>>, today: string): AlmaPurchase[] {
	const debits: Debit[] = txs
		.filter((t) => (isAlmaDebit(t) && !!t.booking_date) || isAlmaCounted(t))
		.map((t) => {
			const read = readAlmaLabel(label(t));
			return { date: t.booking_date, amount: Math.abs(Number(t.transaction_amount.amount)), merchant: read.merchant, rank: t.instalment?.n ?? read.rank, account: t.account ?? 'cm' };
		})
		.filter((d) => Number.isFinite(d.amount) && d.amount > 0)
		.sort((a, b) => a.date.localeCompare(b.date) || a.amount - b.amount);

	const groups: Debit[][] = [];
	for (const d of debits) {
		const fit = groups
			.filter((g) => {
				const last = g.at(-1)!;
				const gap = day(d.date) - day(last.date);
				const shop = g.find((x) => x.merchant)?.merchant ?? '';
				const sameShop = !d.merchant || !shop || d.merchant === shop;
				const sameAmount = Math.abs(d.amount - last.amount) <= AMOUNT_TOLERANCE;
				const afterFees = g.length === 1 && d.amount < last.amount && d.amount >= last.amount * FEES_SHARE && d.merchant === shop;
				return gap >= GAP_MIN && gap <= GAP_MAX && (sameAmount || afterFees) && sameShop && d.account === last.account;
			})
			.sort((a, b) => Number(!!b.find((x) => x.merchant === d.merchant && d.merchant)) - Number(!!a.find((x) => x.merchant === d.merchant && d.merchant)))[0];
		if (fit) fit.push(d);
		else groups.push([d]);
	}

	return groups.map((g) => {
		const first = g[0]!;
		const merchant = g.find((x) => x.merchant)?.merchant ?? '';
		const id = `${first.date}|${first.amount.toFixed(2)}|${first.account}`;
		const ranked = g.findIndex((x) => x.rank !== null);
		const start = ranked >= 0 ? Math.max(1, g[ranked]!.rank! - ranked) : 1;
		const paid = g.map((x, i) => ({ date: x.date, amount: x.amount, n: start + i }));
		const lastPaid = paid.at(-1)!;
		const said = answers[id];
		const count = typeof said === 'number' && said >= 1 ? Math.max(said, lastPaid.n) : null;
		const instalment = lastPaid.amount;
		const recent = day(today) - day(lastPaid.date) <= ACTIVE_DAYS;
		const firstDay = addMonths(first.date, -(start - 1));
		const left =
			count === null
				? []
				: Array.from({ length: count - lastPaid.n }, (_, i) => {
						const n = lastPaid.n + i + 1;
						return { n, of: count, date: addMonths(firstDay, n - 1), amount: instalment };
					});
		return { id, merchant, account: first.account, paid, count, instalment, active: recent && (count === null || left.length > 0), left };
	});
}

/** Planned instalments of the app for the instalments left after today. */
/** Planned instalments the user has not deleted: a deleted one stays deleted. */
export function plannedNotDeleted(planned: readonly Transaction[], deleted: ReadonlySet<string>): Transaction[] {
	return planned.filter((p) => !deleted.has(txKey({ ...p, source: 'manual' })));
}

export function almaPlanned(purchases: readonly AlmaPurchase[], today: string): Transaction[] {
	return purchases
		.filter((p) => p.active)
		.flatMap((p) =>
			p.left
				.filter((i) => i.date > today)
				.map(
					(i): Transaction => ({
						transaction_amount: { amount: i.amount.toFixed(2), currency: 'EUR' },
						booking_date: i.date,
						value_date: '',
						remittance_information: [`${ALMA_PREFIX}${p.merchant || 'paiement en plusieurs fois'}`],
						credit_debit_indicator: 'DBIT',
						account: p.account,
						source: 'manual',
						instalment: { n: i.n, of: i.of }
					})
				)
		);
}
