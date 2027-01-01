import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CategoryId, Transaction } from '../src/lib/types';
import { buildInsights } from '../src/lib/insights';

/** « Points clés » of the home page (review of 2026-11-01): remaining budget never cut, changes in € on complete months only. */

const tx = (label: string, date: string, amount: number, cat: CategoryId): Transaction => ({
	transaction_amount: { amount: Math.abs(amount).toFixed(2), currency: 'EUR' },
	booking_date: date,
	value_date: date,
	remittance_information: [label],
	credit_debit_indicator: amount >= 0 ? 'CRDT' : 'DBIT',
	virtual_category: cat
});

const months = [
	tx('LOYER', '2026-09-05', -700, 'logement'),
	tx('COURSES', '2026-09-12', -100, 'alimentation'),
	tx('CINEMA', '2026-09-20', -20, 'loisirs'),
	tx('LOYER', '2026-10-05', -700, 'logement'),
	tx('COURSES', '2026-10-12', -260, 'alimentation'),
	tx('CINEMA', '2026-10-20', -60, 'loisirs'),
	tx('TELEPHONE', '2026-10-08', -90, 'abonnements')
];

test('insights: the remaining budget comes first, so the three kept never drop it', () => {
	const list = buildInsights(months, {}, { alimentation: 400, logement: 800 }, '2026-10');
	assert.equal(list[0]!.id, 'budget');
	assert.ok(list.slice(0, 3).some((i) => i.id === 'budget'));
});

test('insights: category changes read in euros above 50 €, never in percent', () => {
	const list = buildInsights(months, {}, {}, '2026-10');
	const changes = list.filter((i) => i.id.startsWith('variation-'));
	assert.deepEqual(changes.map((i) => i.id), ['variation-alimentation', 'variation-abonnements']);
	assert.match(changes[0]!.text, /^Alimentation : \+160,00\s€ vs mois dernier$/);
	assert.ok(changes.every((i) => !i.text.includes('%')));
});

test('insights: no category change on a partial month (billing dates shift)', () => {
	const list = buildInsights(months, {}, { alimentation: 400 }, '2026-10', undefined, { cutoffDay: 22 });
	assert.ok(!list.some((i) => i.id.startsWith('variation-')));
	assert.deepEqual(list.map((i) => i.id), ['budget', 'biggest']);
});
