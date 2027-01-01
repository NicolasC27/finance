import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Transaction } from '../src/lib/types';
import { monthBuckets, monthSpan, stackTop } from '../src/lib/monthStrip';

const tx = (amount: number, date: string): Transaction => ({
	transaction_amount: { amount: Math.abs(amount).toFixed(2), currency: 'EUR' },
	booking_date: date,
	value_date: date,
	remittance_information: ['CB TEST'],
	credit_debit_indicator: amount >= 0 ? 'CRDT' : 'DBIT'
});

test('month span crosses years and keeps the latest months when capped', () => {
	assert.deepEqual(monthSpan('2025-11', '2026-02'), ['2025-11', '2025-12', '2026-01', '2026-02']);
	assert.deepEqual(monthSpan('2025-01', '2026-12', 3), ['2026-10', '2026-11', '2026-12']);
});

test('month buckets keep empty months so gaps show', () => {
	const b = monthBuckets([tx(-21.9, '2026-07-03'), tx(-4.65, '2026-09-10'), tx(-47.35, '2026-09-20')]);
	assert.deepEqual(b.map((x) => [x.month, x.ops.length]), [['2026-07', 1], ['2026-08', 0], ['2026-09', 2]]);
	assert.equal(Math.round(b[2]!.total * 100), 5200);
	assert.deepEqual(monthBuckets([]), []);
});

test('a month keeps its three largest keys, stacked in the order of the whole span', () => {
	const july = new Map([['rent', 700], ['food', 300], ['fun', 80], ['car', 40]]);
	const august = new Map([['trip', 900], ['food', 350], ['rent', 700], ['fun', 20], ['fee', 0]]);
	const [a, b] = stackTop([july, august]);
	assert.deepEqual(a, [{ id: 'rent', amount: 700 }, { id: 'food', amount: 300 }, { id: 'fun', amount: 80 }]);
	assert.deepEqual(b!.map((p) => p.id), ['rent', 'trip', 'food']);
	assert.deepEqual(stackTop([new Map([['fee', 0]]), new Map()]), [[], []]);
	assert.deepEqual(stackTop([july], 1), [[{ id: 'rent', amount: 700 }]]);
});
