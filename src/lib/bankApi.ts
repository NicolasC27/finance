import type { Transaction } from './types';

/**
 * Bank connection (#306, Enable Banking, PSD2 account access): the shapes the server returns and
 * their mapping to the app's operations. The Berlin Group fields are the app's own (booking_date,
 * value_date, remittance_information, credit_debit_indicator), so the mapping keeps them as they are.
 */

export interface BankAccount {
	uid: string;
	iban: string | null;
	name: string | null;
	currency: string;
}

export interface RawBankTransaction {
	account_uid?: string;
	transaction_amount?: { amount?: unknown; currency?: unknown };
	credit_debit_indicator?: unknown;
	status?: unknown;
	booking_date?: unknown;
	value_date?: unknown;
	transaction_date?: unknown;
	remittance_information?: unknown;
	creditor?: { name?: unknown } | null;
	debtor?: { name?: unknown } | null;
	balance_after_transaction?: { amount?: unknown } | null;
}

export interface BankFetch {
	aspsp: string;
	accounts: (BankAccount & { aspsp?: string; balance?: number | null; balanceDate?: string | null })[];
	transactions: RawBankTransaction[];
	/** Banks not read this time (expired, refused), said in French. */
	failed?: string[];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: unknown): string | null => (typeof v === 'string' && DAY.test(v.slice(0, 10)) ? v.slice(0, 10) : null);

/** Bank codes of French IBANs known as Crédit Mutuel (10278) and CIC (30066); the bank's name covers the other federations. */
const CM_BANK_CODES = new Set(['10278', '30066']);

/** Short ascii name of a bank for account ids: « Boursorama Banque » → 'boursorama'. */
const bankSlug = (aspsp: string): string => aspsp.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z]+/)?.[0] ?? 'bank';

/**
 * Account id of the app for a bank account: 'cm-' + the 11-digit account number for a Crédit Mutuel
 * or CIC IBAN (the id the CSV and XLSX imports use, so the duplicate guard sees one account),
 * otherwise the bank's short name + the account number (« boursorama-00012345678 »), or the end of
 * the uid without IBAN.
 */
export function bankAccountId(a: Pick<BankAccount, 'iban' | 'uid'>, aspsp = ''): string {
	const iban = (a.iban ?? '').replace(/\s+/g, '').toUpperCase();
	if (/^FR\d{2}\d{10}[0-9A-Z]{11}\d{2}$/.test(iban)) {
		const bank = iban.slice(4, 9);
		const number = iban.slice(14, 25);
		if (CM_BANK_CODES.has(bank) || /cr[ée]dit mutuel|\bcic\b/i.test(aspsp)) return `cm-${number}`;
		return `${bankSlug(aspsp)}-${number}`;
	}
	return `${bankSlug(aspsp)}-${(iban || a.uid).slice(-11)}`;
}

/** Masked IBAN for display: FR76 •••• 1234. */
export const maskIban = (iban: string | null): string => {
	const s = (iban ?? '').replace(/\s+/g, '');
	return s.length > 8 ? `${s.slice(0, 4)} •••• ${s.slice(-4)}` : s || 'compte sans IBAN';
};

/**
 * Booked operations as app transactions (source 'bank-api'). Pending ones are left out: their label
 * and date change once booked and they would come back twice. Without remittance text, the other
 * party's name stands as the label.
 */
export function mapBankTransactions(f: BankFetch): { txs: Transaction[]; ignored: number } {
	const byUid = new Map(f.accounts.map((a) => [a.uid, a]));
	const txs: Transaction[] = [];
	let ignored = 0;
	for (const t of f.transactions) {
		const booking = day(t.booking_date) ?? day(t.value_date) ?? day(t.transaction_date);
		const raw = Number(t.transaction_amount?.amount);
		const dir = t.credit_debit_indicator === 'CRDT' || t.credit_debit_indicator === 'DBIT' ? t.credit_debit_indicator : raw < 0 ? 'DBIT' : null;
		if ((t.status !== undefined && t.status !== 'BOOK') || !booking || !Number.isFinite(raw) || raw === 0 || !dir) {
			ignored++;
			continue;
		}
		const remittance = (Array.isArray(t.remittance_information) ? t.remittance_information : []).filter((s): s is string => typeof s === 'string' && s.trim() !== '').map((s) => s.replace(/\s+/g, ' ').trim());
		const party = dir === 'DBIT' ? t.creditor?.name : t.debtor?.name;
		const label = remittance.length ? remittance : typeof party === 'string' && party.trim() ? [party.trim()] : ['Opération bancaire'];
		const account = t.account_uid ? byUid.get(t.account_uid) : undefined;
		const after = Number(t.balance_after_transaction?.amount);
		txs.push({
			transaction_amount: { amount: Math.abs(raw).toFixed(2), currency: typeof t.transaction_amount?.currency === 'string' ? t.transaction_amount.currency : 'EUR' },
			booking_date: booking,
			value_date: day(t.value_date) ?? booking,
			remittance_information: label,
			credit_debit_indicator: dir,
			source: 'bank-api',
			account: account ? bankAccountId(account, account.aspsp ?? f.aspsp) : 'bank',
			...(t.balance_after_transaction && Number.isFinite(after) ? { balance_after: after } : {})
		});
	}
	return { txs, ignored };
}

/** First day to ask for: a week before the last sync (late bookings), or a year back the first time. */
export function syncSince(last: string | null, today: string): string {
	const base = new Date(`${(last && DAY.test(last) ? last : today)}T12:00:00Z`);
	base.setUTCDate(base.getUTCDate() - (last ? 7 : 365));
	return base.toISOString().slice(0, 10);
}

/** PSD2 consents last 180 days at most (some banks give more): the ring of a bank card is full at 180 days left. */
const CONSENT_DAYS = 180;

export const daysLeft = (validUntil: string, now = Date.now()): number => Math.ceil((Date.parse(validUntil) - now) / 86_400_000);

/** Share of the consent still left, 0–1, for the ring around a bank's logo (#307). */
export const consentShare = (validUntil: string, now = Date.now()): number => Math.min(1, Math.max(0, daysLeft(validUntil, now) / CONSENT_DAYS));

/** Sum of the last read balances of a bank's accounts (null when none was read). */
export function sessionBalance(s: { accounts: Pick<BankAccount, 'uid'>[] }, mark: { balances?: Record<string, { balance: number | null }> } | null): number | null {
	const values = s.accounts.map((a) => mark?.balances?.[a.uid]?.balance).filter((v): v is number => typeof v === 'number');
	return values.length ? values.reduce((a, b) => a + b, 0) : null;
}

/** Return address of the bank (pasted text) when it carries the code and the state. */
export const looksLikeReturn = (text: string): boolean => /[?&]code=[^&\s]+/.test(text) && /[?&]state=[^&\s]+/.test(text);
