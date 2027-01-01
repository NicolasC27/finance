import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feedDays, usualDaySpend } from '../src/lib/txFeed';
import type { Transaction } from '../src/lib/types';

const op = (date: string, amount: number): Transaction => ({ transaction_amount: { amount: Math.abs(amount).toFixed(2), currency: 'EUR' }, booking_date: date, value_date: date, remittance_information: ['X'], credit_debit_indicator: amount < 0 ? 'DBIT' : 'CRDT', source: 'cm-csv' });

test('fil: one block per day with spending and income', () => {
	const days = feedDays([op('2026-11-05', -12.99), op('2026-11-05', 40), op('2026-11-05', -27.99), op('2026-11-04', -68.20)], () => true);
	assert.deepEqual(days.map((d) => [d.day, d.txs.length, d.spend, d.income]), [
		['2026-11-05', 3, 40.98, 40],
		['2026-11-04', 1, 68.20, 0]
	]);
	assert.equal(feedDays([op('2026-11-05', -10)], () => false)[0]!.spend, 0);
});

test('fil: usual day = median of the days with spending', () => {
	assert.equal(usualDaySpend([op('2026-11-01', -10), op('2026-11-02', -30), op('2026-11-02', -10), op('2026-11-03', -100), op('2026-11-03', 500)], () => true), 40);
	assert.equal(usualDaySpend([op('2026-11-01', -10), op('2026-11-02', -30)], () => true), 20);
	assert.equal(usualDaySpend([], () => true), 0);
});
