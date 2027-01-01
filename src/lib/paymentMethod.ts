import type { Transaction } from './types';

/**
 * How an operation was paid (#327), read from its account and label: « PAIEMENT CB / PSC / MOB » and
 * « CARTE » are card payments (contactless, mobile), « PRLV » a direct debit, « VIR » a transfer,
 * « RETRAIT » a withdrawal, « REM CHQ » a cheque. Pure, null when the label does not say.
 */

export type PaymentMethod = 'carte' | 'prelevement' | 'virement' | 'retrait' | 'cheque' | 'paypal' | 'especes';

export interface PaymentInfo {
	method: PaymentMethod;
	/** Precision for the tooltip (« sans contact », « carte Krak »…). */
	detail?: string;
}

export const METHOD_LABELS: Readonly<Record<PaymentMethod, string>> = {
	carte: 'Carte bancaire',
	prelevement: 'Prélèvement',
	virement: 'Virement',
	retrait: 'Retrait d’espèces',
	cheque: 'Chèque',
	paypal: 'PayPal',
	especes: 'Espèces'
};

const RULES: readonly [RegExp, PaymentInfo][] = [
	[/^PAIEMENTS? PSC\b/, { method: 'carte', detail: 'sans contact' }],
	[/^PAIEMENTS? MOB\b/, { method: 'carte', detail: 'paiement mobile' }],
	[/^CARTE KRAK\b/, { method: 'carte', detail: 'carte Krak' }],
	[/^(PAIEMENTS? (CB|CARTE)|CB |CARTE\b)/, { method: 'carte' }],
	[/^(PRLV|PRELEVEMENT|PRÉLÈVEMENT|ECH(EANCE)? PRET|MENSUALITE)\b/, { method: 'prelevement' }],
	[/^VIR(EMENT)? INST/, { method: 'virement', detail: 'instantané' }],
	[/^(VIR|VIREMENT)\b/, { method: 'virement' }],
	[/^(RETRAIT|RET DAB)\b/, { method: 'retrait' }],
	[/^(REM(ISE)? (CHQ|CHEQUE)|CHQ|CHEQUE)\b/, { method: 'cheque' }],
	[/\bPAYPAL\b/, { method: 'paypal' }]
];

export function paymentMethod(tx: Transaction): PaymentInfo | null {
	if (tx.source === 'cash') return { method: 'especes' };
	if (tx.source === 'portage' || tx.source === 'kraken' || tx.source === 'kraken-csv') return null;
	const account = tx.account ?? '';
	if (account.startsWith('paypal')) return { method: 'paypal', detail: 'compte PayPal' };
	if (account === 'krak-card') return { method: 'carte', detail: 'carte Krak' };
	const label = tx.remittance_information.join(' ').replace(/\s+/g, ' ').trim().toUpperCase();
	for (const [re, info] of RULES) if (re.test(label)) return info;
	return null;
}
