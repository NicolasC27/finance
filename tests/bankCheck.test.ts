import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Transaction } from '../src/lib/types';
import { checkBalance, summarizeChecks } from '../src/lib/bankCheck';

const ACC = 'cm-00012345678';
function op(date: string, amount: number, extra: Partial<Transaction> = {}): Transaction {
	return {
		transaction_amount: { amount: Math.abs(amount).toFixed(2), currency: 'EUR' },
		booking_date: date,
		value_date: date,
		remittance_information: [`OP ${date} ${amount}`],
		credit_debit_indicator: amount < 0 ? 'DBIT' : 'CRDT',
		account: ACC,
		source: 'cm-csv',
		...extra
	};
}
const view = (balance: number, more = {}) => ({ id: ACC, balance, computedFrom: 'balance' as const, ...more });
const bank = (balance: number | null, date: string | null = '2026-11-05') => ({ balance, date });

test('same balance: no gap', () => {
	assert.equal(checkBalance(view(1000), bank(1000), [])?.gap, 0);
});

test('a real difference is reported, bank minus app', () => {
	assert.equal(checkBalance(view(1000), bank(987.6), [])?.gap, -12.4);
});

test('operations booked after the bank day do not count', () => {
	const c = checkBalance(view(950), bank(1000), [op('2026-11-06', -50), op('2026-11-05', -10)]);
	assert.equal(c?.app, 1000);
	assert.equal(c?.gap, 0);
});

test('an entry typed by hand is not a gap', () => {
	assert.equal(checkBalance(view(970, { manualCounted: -30 }), bank(1000), [op('2026-11-06', -30, { source: 'manual' })])?.gap, 0);
});

test('a balance that includes pending operations agrees', () => {
	assert.equal(checkBalance(view(1000), bank(985), [op('2026-11-05', -15, { value_date: '' })])?.gap, 0);
});

test('nothing to compare: no bank figure, or an account summed from its first import', () => {
	assert.equal(checkBalance(view(1000), bank(null), []), null);
	assert.equal(checkBalance(view(1000), undefined, []), null);
	assert.equal(checkBalance({ id: ACC, balance: 1000, computedFrom: 'flow' }, bank(1000), []), null);
});

test('a declared balance can be compared even without a balance column', () => {
	assert.equal(checkBalance({ id: ACC, balance: 1000, computedFrom: 'flow', declared: 1000 }, bank(1000), [])?.gap, 0);
});

test('two gaps of opposite sign do not cancel out', () => {
	const c = (gap: number) => ({ bank: 0, app: 0, gap, day: null });
	assert.deepEqual(summarizeChecks([c(5), c(-5)]), { ok: false, gap: 10 });
	assert.deepEqual(summarizeChecks([c(0), null]), { ok: true, gap: 0 });
	assert.equal(summarizeChecks([null]), null);
});
