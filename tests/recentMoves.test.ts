import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recentMoves } from '../src/lib/recentMoves.ts';
import type { Transaction } from '../src/lib/types.ts';

const tx = (date: string, amount: number, label: string, extra: Partial<Transaction> = {}): Transaction => ({
	transaction_amount: { currency: 'EUR', amount: String(Math.abs(amount)) },
	booking_date: date,
	value_date: date,
	remittance_information: [label],
	credit_debit_indicator: amount >= 0 ? 'CRDT' : 'DBIT',
	account: 'cm-1',
	...extra
});

test('the last movements of the asked accounts come newest first', () => {
	const moves = recentMoves([tx('2026-10-02', -20, 'A'), tx('2026-10-09', 1500, 'B'), tx('2026-10-05', -8, 'C', { account: 'cm-2' }), tx('2026-10-07', -3, 'D', { account: 'other' })], ['cm-1', 'cm-2']);
	assert.deepEqual(moves.map((m) => [m.date, m.amount, m.account]), [['2026-10-09', 1500, 'cm-1'], ['2026-10-05', -8, 'cm-2'], ['2026-10-02', -20, 'cm-1']]);
});

test('a pending operation leads the list, without a date', () => {
	const moves = recentMoves([tx('2026-10-09', -5, 'Dated'), tx('2026-10-08', -12, 'Pending', { value_date: '' })], ['cm-1']);
	assert.deepEqual(moves.map((m) => [m.date, m.amount]), [['', -12], ['2026-10-09', -5]]);
});

test('entries that never touched the account are left out', () => {
	const moves = recentMoves([tx('2026-10-09', -9, 'Voucher', { source: 'portage' }), tx('2026-10-09', -30, 'Cash', { source: 'cash' }), tx('', -100, 'Later', { source: 'manual', instalment: { n: 2, of: 3 }, value_date: '' }), tx('2026-10-01', -1, 'Real')], ['cm-1']);
	assert.deepEqual(moves.map((m) => m.amount), [-1]);
});

test('the list stops at the limit and keeps the import order within a day', () => {
	const sameDay = [tx('2026-10-09', -1, 'First'), tx('2026-10-09', -2, 'Second'), tx('2026-10-09', -3, 'Third')];
	assert.deepEqual(recentMoves(sameDay, ['cm-1'], 2).map((m) => m.amount), [-1, -2]);
	assert.deepEqual(recentMoves(sameDay, ['cm-1'], 0), []);
});

test('an operation without an account belongs to the default one', () => {
	const moves = recentMoves([tx('2026-10-09', -4, 'Demo', { account: undefined })], ['cm']);
	assert.equal(moves.length, 1);
});
