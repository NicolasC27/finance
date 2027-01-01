import { test } from 'node:test';
import assert from 'node:assert/strict';
import { subcategorize } from '../src/lib/subcategories';
import type { Transaction } from '../src/lib/types';

test('a credit the bank files under « Salaire / prime » is a salary', () => {
	const tx = {
		booking_date: '2026-01-29',
		value_date: '2026-01-29',
		transaction_amount: { amount: '2500.00', currency: 'EUR' },
		credit_debit_indicator: 'CRDT',
		status: 'BOOK',
		remittance_information: ['VIR SAS EMPLOYEUR EXEMPLE'],
		bank_category: 'Revenus professionnels',
		bank_subcategory: 'Salaire / prime'
	} as Transaction;
	assert.equal(subcategorize(tx), 'salaire');
});
