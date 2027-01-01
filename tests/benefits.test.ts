import { test } from 'node:test';
import assert from 'node:assert/strict';
import { benefitsSummary } from '../src/lib/benefits';
import type { WalletCard } from '../src/lib/swileOrders';

const card = (id: string, name: string, value: number, expires: string, used = false): WalletCard => ({
	order: { id, code: id, date: '2026-10-01', state: 'Delivered', total: value, lines: [{ name, quantity: 1, unit: value }], paidWith: ['Culture'], documents: [] },
	card: { code: 'X1', value, expires },
	used
});

test('what is left to spend adds the wallets and the cards not spent; the next expiry is the soonest one to come', () => {
	const s = benefitsSummary({ meal: 40, culture: { balance: 100, expires: '2027-10-13' }, cards: [card('a', 'Fnac Culture', 30, '2027-11-01'), card('b', 'Steam - Crédit Steam', 20, '2027-09-21'), card('c', 'Fnac Culture', 50, '2027-01-01', true)], wawashiToCome: 12.5 }, '2026-11-04');
	assert.equal(s.total, 190);
	assert.deepEqual(s.parts.map((p) => [p.short, p.amount]), [['repas', 40], ['culture', 100], ['cartes', 50]]);
	assert.equal(s.toCome, 12.5);
	assert.deepEqual(s.next, { label: 'carte Steam', date: '2027-09-21', soon: false, inDays: 321 });
});

test('an expiry within a month is flagged; empty wallets are left out', () => {
	const s = benefitsSummary({ culture: { balance: 0 }, cards: [card('a', 'Fnac Culture', 30, '2026-11-20')], wawashiToCome: 0 }, '2026-11-04');
	assert.deepEqual(s.parts.map((p) => p.short), ['cartes']);
	assert.equal(s.next?.soon, true);
});
