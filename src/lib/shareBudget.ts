import type { CategoryId, Transaction } from './types';
import { claimDue, keptValue, soldValue, type ClaimStatus, type RefundClaim } from './refunds';
import type { VoucherCostRatio } from './portage';
import { formatEUR } from './format';

/**
 * Budget effect of spends made for someone (#265), pure and testable. Three kinds of claims:
 * - « net » (claims made before #265, health, shops, advances): the refund is moved into the
 *   spend's category when it arrives (syncRefundCategories), as before;
 * - « part » (a shared spend with an explicit share): only my part counts, in the month of the
 *   spend, through a computed credit line worth the friend's part; the money they give back
 *   (transfer or cash) leaves the budget instead of being netted a second time;
 * - « resale » (culture vouchers sold to a friend at a rate): the voucher spend leaves the spending,
 *   the money received is neither income nor refund, and the discount lowers the income (Revenus);
 *   when only part of them is sold, the part kept stays a spend in its category.
 * « On est quittes » closes the claims: what was not given back becomes my expense.
 */

/** Account of the computed lines (budget only, never the balances). */
export const SHARE_ACCOUNT = 'ardoise';
/** Resale rate offered by default (55 % of the voucher value). */
export const RESALE_RATE = 0.55;
export const DISCOUNT_LABEL = 'Décote revente chèques culture';

export type ShareKind = 'net' | 'part' | 'resale';

/** How a claim reaches the budget: netting of the refund (old claims), my part only, or a resale. */
export function shareKind(claim: RefundClaim): ShareKind {
	if (claim.source !== 'personne' || claim.share === undefined || !claim.shared) return 'net';
	return claim.resale ? 'resale' : 'part';
}

/** Spend behind a claim, as it is now (its label and current category). */
export interface SpendInfo {
	label: string;
	categoryId: CategoryId;
}

/** Money that came in: a bank credit or a cash entry of the wallet. */
export interface MoneyIn {
	date: string;
	amount: number;
	categoryId: CategoryId;
	label: string;
}

export interface ShareBudget {
	/** Computed lines to add to the budget operations. */
	lines: Transaction[];
	/** Keys out of the budget: resold voucher spends, money given back on « part » and « resale » claims. */
	excluded: Map<string, string>;
}

export interface ResaleView {
	/** Value of the vouchers sold. */
	amount: number;
	/** Value of the vouchers kept. */
	kept: number;
	rate: number;
	/** Received so far, or expected while unpaid. */
	received: number;
	paid: boolean;
	discount: number;
	/** ≈ salary the vouchers stood for (amount × ratio), before and after income tax. */
	cost: number | null;
	gain: number | null;
	costAfterTax: number | null;
	gainAfterTax: number | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const signed = (n: number) => `${n >= 0 ? '+' : '−'}${formatEUR(Math.abs(n))}`;

/** Figures of a resale: what came in, the discount, and the real gain against the salary the vouchers stood for. */
export function resaleView(status: ClaimStatus, ratio: VoucherCostRatio | null): ResaleView {
	const amount = soldValue(status.claim);
	const due = claimDue(status.claim);
	const paid = status.state === 'refunded' || status.refunded >= due - 0.005;
	const received = paid ? r2(Math.min(status.refunded, due)) : due;
	const cost = ratio ? r2(amount * ratio.beforeTax) : null;
	const costAfterTax = ratio ? r2(amount * ratio.afterTax) : null;
	return {
		amount,
		kept: keptValue(status.claim),
		rate: amount > 0 ? due / amount : 0,
		received,
		paid,
		discount: r2(amount - due),
		cost,
		gain: cost === null ? null : r2(received - cost),
		costAfterTax,
		gainAfterTax: costAfterTax === null ? null : r2(received - costAfterTax)
	};
}

/** Tooltip of a resale: received, real cost, real gain (sign shown), and the after-tax view. */
export function resaleText(status: ClaimStatus, ratio: VoucherCostRatio | null): string {
	const v = resaleView(status, ratio);
	const pct = Math.round(v.rate * 1000) / 10;
	const lines = [`${formatEUR(v.amount)} de chèques revendus à ${pct.toLocaleString('fr-FR')} % à ${status.claim.who} : ${formatEUR(v.received)} ${v.paid ? 'reçus' : 'attendus'}, décote ${formatEUR(v.discount)} retirée des revenus.`];
	if (v.kept > 0.005) lines.push(`Tu gardes ${formatEUR(v.kept)} : ils comptent en dépense.`);
	if (ratio && v.cost !== null && v.gain !== null && v.costAfterTax !== null && v.gainAfterTax !== null) {
		lines.push(`Coût réel ≈ ${formatEUR(v.cost)} (1 € de chèque ≈ ${ratio.beforeTax.toLocaleString('fr-FR', { maximumFractionDigits: 3 })} € de net avant impôt) : gain réel ≈ ${signed(v.gain)}.`);
		lines.push(`Après impôt (${ratio.taxRate.toLocaleString('fr-FR')} %) : coût ≈ ${formatEUR(v.costAfterTax)}, gain ≈ ${signed(v.gainAfterTax)}.`);
	} else lines.push('Coût réel inconnu : il faut une fiche de paie et le compte d’activité du même mois.');
	return lines.join('\n');
}

function line(date: string, amount: number, label: string, categoryId: CategoryId, note: string): Transaction {
	return {
		transaction_amount: { amount: Math.abs(amount).toFixed(2), currency: 'EUR' },
		booking_date: date,
		value_date: date,
		remittance_information: [label],
		credit_debit_indicator: amount >= 0 ? 'CRDT' : 'DBIT',
		source: 'portage',
		account: SHARE_ACCOUNT,
		virtual_category: categoryId,
		note
	};
}

/** Computed line of the ardoise (budget only). */
export function isShareLine(tx: Transaction): boolean {
	return tx.account === SHARE_ACCOUNT && tx.source === 'portage';
}

/**
 * Lines and exclusions of every « part » and « resale » claim. `spendOf` gives the spend as it is
 * now, `moneyOf` the bank credit or cash entry behind a payment key (a payment noted by hand
 * without money behind it has none). Money that also pays « net » claims, or more than the claims
 * take, leaves the budget too, and lines put those parts back where netting would have.
 */
export function shareBudget(statuses: readonly ClaimStatus[], spendOf: (key: string) => SpendInfo | undefined, moneyOf: (key: string) => MoneyIn | undefined, ratio: VoucherCostRatio | null): ShareBudget {
	const lines: Transaction[] = [];
	const excluded = new Map<string, string>();
	const touched = new Set<string>();
	const shares = new Map<string, { status: ClaimStatus; amount: number }[]>();
	for (const s of statuses) for (const p of s.payments) shares.set(p.key, [...(shares.get(p.key) ?? []), { status: s, amount: p.amount }]);
	for (const s of statuses) {
		const kind = shareKind(s.claim);
		if (kind === 'net') continue;
		const c = s.claim;
		const spend = spendOf(c.expenseKey);
		const category = spend?.categoryId ?? c.categoryId;
		const label = spend?.label ?? c.who;
		const due = claimDue(c);
		const owed = c.closed ? r2(Math.min(s.refunded, due)) : due;
		const forgiven = c.closed ? r2(Math.max(0, due - s.refunded)) : 0;
		const received = `${formatEUR(s.refunded)} rendus${c.mode === 'liquide' ? ' en liquide' : ''}`;
		if (kind === 'part') {
			if (owed > 0.005) lines.push(line(c.date, owed, `Part de ${c.who} · ${label}`, category, `${c.who} te doit ${formatEUR(due)} sur ${formatEUR(c.expected)} : seule ta part compte, ce mois-ci ; ce qu’il te rend ne compte plus. ${received}.${forgiven > 0.005 ? ` On est quittes : ${formatEUR(forgiven)} offerts.` : ''}`));
		} else {
			excluded.set(c.expenseKey, `Chèques revendus à ${c.who} : hors dépenses, la décote compte dans Revenus`);
			const discount = r2(soldValue(c) - due);
			const kept = keptValue(c);
			if (kept > 0.005) lines.push(line(c.date, -kept, `Part gardée · ${label}`, category, `Tu gardes ${formatEUR(kept)} sur ${formatEUR(c.expected)} : seule cette part compte en dépense.`));
			if (discount > 0.005) lines.push(line(c.date, -discount, `${DISCOUNT_LABEL} · ${label}`, 'revenus', resaleText(s, ratio)));
			if (forgiven > 0.005) lines.push(line(c.date, -forgiven, `Revente non payée · ${c.who} · ${label}`, category, `On est quittes : ${formatEUR(forgiven)} jamais rendus, comptés comme un cadeau.`));
		}
		for (const p of s.payments) if (moneyOf(p.key)) touched.add(p.key);
	}
	for (const key of touched) {
		const money = moneyOf(key)!;
		const parts = shares.get(key) ?? [];
		const who = [...new Set(parts.map((x) => x.status.claim.who))].join(', ');
		excluded.set(key, `Rendu par ${who} : déjà compté le jour de la dépense (sa part ou la revente), pas une seconde fois`);
		for (const x of parts) {
			if (shareKind(x.status.claim) !== 'net') continue;
			lines.push(line(money.date, x.amount, `Remboursement · ${x.status.claim.who}`, x.status.claim.categoryId, `Part de « ${money.label} » qui rembourse une dépense : déduite de sa catégorie`));
		}
		const rest = r2(money.amount - parts.reduce((sum, x) => sum + x.amount, 0));
		if (rest > 0.005) lines.push(line(money.date, rest, `Reste · ${money.label}`, money.categoryId, `Ce que « ${money.label} » apporte en plus de ce qu’on te devait`));
	}
	return { lines: dedupe(lines), excluded };
}

/** Identical lines (same day, amount and label) told apart, as the bank does. */
function dedupe(lines: Transaction[]): Transaction[] {
	const seen = new Map<string, number>();
	return lines.map((tx) => {
		const k = `${tx.booking_date}|${tx.credit_debit_indicator}|${tx.transaction_amount.amount}|${tx.remittance_information[0]}`;
		const n = seen.get(k) ?? 0;
		seen.set(k, n + 1);
		return n ? { ...tx, dup_index: n } : tx;
	});
}
