import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchDoubt, matchExpenseReport, type ExpenseReport } from '../src/lib/portage';
import type { Transaction } from '../src/lib/types';

const card = (date: string, amount: number, label: string): Transaction => ({
	transaction_amount: { amount: amount.toFixed(2), currency: 'EUR' },
	booking_date: date,
	value_date: date,
	remittance_information: [label],
	credit_debit_indicator: 'DBIT',
	account: 'cm-1'
});
const key = (t: Transaction) => `${t.booking_date}|${t.remittance_information[0]}|${t.transaction_amount.amount}`;
const report = (montant: number, devise?: { montant: number; code: string }): ExpenseReport => ({ numero: 'T1', mois: '2026-09', total: montant, lignes: [{ id: 'T1-1', n: 1, date: '2026-09-10', nature: 'Logiciel', type: '', montant, ...(devise ? { devise } : {}) }] });

test('a foreign-currency line kept « à confirmer » says the gap is the exchange, the day and that no other purchase fits', () => {
	const [r] = matchExpenseReport(report(50, { montant: 55, code: 'USD' }), [card('2026-09-11', 52, 'PAIEMENT CB 1009 SOME TOOLS')], {}, key);
	assert.equal(r!.etat, 'probable');
	assert.deepEqual(matchDoubt(r!), { gap: 2, pct: 4, days: 0, exchange: true, others: 0 });
});

test('a euro line: plain gap, the purchase a day later, and the other purchases that fit too', () => {
	const [r] = matchExpenseReport(report(100), [card('2026-09-12', 102, 'PAIEMENT CB 1109 SHOP A'), card('2026-09-12', 103, 'PAIEMENT CB 1209 SHOP B')], {}, key);
	assert.deepEqual(matchDoubt(r!), { gap: 2, pct: 2, days: 1, exchange: false, others: 1 });
	const [sure] = matchExpenseReport(report(100), [card('2026-09-10', 100, 'PAIEMENT CB 1009 SHOP A')], {}, key);
	assert.equal(matchDoubt(sure!), null);
});
