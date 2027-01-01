import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewWeek, weekSpend } from '../src/lib/weeklyReview';
import type { CategoryId, Transaction } from '../src/lib/types';

const op = (date: string, amount: number, label = 'X'): Transaction => ({ transaction_amount: { amount: Math.abs(amount).toFixed(2), currency: 'EUR' }, booking_date: date, value_date: date, remittance_information: [label], credit_debit_indicator: amount < 0 ? 'DBIT' : 'CRDT', source: 'cm-csv' });
const catOf = (tx: Transaction): CategoryId => (tx.remittance_information[0] === 'RESTO' ? 'loisirs' : tx.credit_debit_indicator === 'CRDT' ? 'revenus' : 'alimentation');

test('week: total, usual week, biggest spend, drifting category, days', () => {
	const txs = [
		op('2026-11-08', -30), op('2026-11-05', -80, 'RESTO'), op('2026-11-03', -20), op('2026-11-04', 2000),
		op('2026-10-30', -50), op('2026-10-23', -60), op('2026-10-16', -40), op('2026-10-10', -20, 'RESTO')
	];
	const w = weekSpend(txs, catOf, '2026-11-08');
	assert.equal(w.from, '2026-11-02');
	assert.equal(w.total, 130);
	assert.equal(w.usual, 45);
	assert.equal(w.biggest?.amount, 80);
	assert.deepEqual(w.drift, { id: 'loisirs', amount: 80, usual: 0 });
	assert.equal(w.days.length, 7);
	assert.equal(w.days.at(-1)!.amount, 30);
});

test('week: the review week is the Sunday it ends on', () => {
	assert.equal(reviewWeek('2026-11-08'), '2026-11-08');
	assert.equal(reviewWeek('2026-11-06'), '2026-11-08');
	assert.equal(reviewWeek('2026-11-09'), '2026-11-15');
});

test('week: a week without spending counts as 0 in the usual week (not before the history began)', () => {
	const txs = [op('2026-11-08', -150), op('2026-10-31', -200), op('2026-10-10', -200)];
	const w = weekSpend(txs, catOf, '2026-11-08');
	assert.equal(w.usual, 100);
	assert.equal(weekSpend([op('2026-11-08', -150), op('2026-10-31', -200)], catOf, '2026-11-08').usual, 200);
});
