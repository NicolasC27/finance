import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consentShare, daysLeft, looksLikeReturn, sessionBalance } from '../src/lib/bankApi';

const now = Date.parse('2026-11-05T12:00:00Z');

test('bank cards: consent left (#307)', () => {
	assert.equal(daysLeft('2026-11-15T12:00:00Z', now), 10);
	assert.equal(consentShare('2026-11-05T11:00:00Z', now), 0);
	assert.ok(Math.abs(consentShare('2027-02-03T12:00:00Z', now) - 0.5) < 0.01);
	assert.equal(consentShare('2027-05-04T12:00:00Z', now), 1);
});

test('bank cards: balance of a bank = sum of the read balances', () => {
	const s = { accounts: [{ uid: 'a' }, { uid: 'b' }] };
	assert.equal(sessionBalance(s, null), null);
	assert.equal(sessionBalance(s, { balances: { a: { balance: 10.5 }, b: { balance: null } } }), 10.5);
});

test('bank cards: the pasted return address of the bank is recognised', () => {
	assert.equal(looksLikeReturn('https://localhost:5210/__bank/callback?state=abc&code=123'), true);
	assert.equal(looksLikeReturn('https://localhost:5210/__bank/callback?error=access_denied&state=abc'), false);
	assert.equal(looksLikeReturn('hello'), false);
});
