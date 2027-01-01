import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSchedule, taxAsideItems } from '../src/lib/schedule.ts';

const entry = { month: '2026-11', date: '2026-11-08', year: 2026, amount: 159 };

test('money set aside is listed as done, in the tax group', () => {
	const [item] = taxAsideItems([entry], '2026-11-01', '2026-12-31');
	assert.equal(item!.done, true);
	assert.equal(item!.categoryId, 'impots');
	assert.equal(item!.amount, 159);
});

test('it stays out of the range and never replaces a real debit', () => {
	assert.deepEqual(taxAsideItems([entry], '2026-12-01', '2026-12-31'), []);
	const debit = { id: 'debit:x:2026-11-09', date: '2026-11-09', kind: 'debit' as const, label: 'Abonnement', amount: 159, href: '/' };
	const merged = buildSchedule([taxAsideItems([entry], '2026-11-01', '2026-12-31'), [debit]], '2026-11-01', '2026-12-31');
	assert.equal(merged.length, 2);
});
