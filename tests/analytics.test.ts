import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CategoryId, Transaction } from '../src/lib/types';
import { monthDrivers, monthlyAnalytics, monthRange, movingAverage, pctChange, savingsMonths, seriesStats } from '../src/lib/analytics';

const tx = (label: string, booking: string, amount: string, cd: 'DBIT' | 'CRDT' = 'DBIT', extra: Partial<Transaction> = {}): Transaction =>
	({
		transaction_amount: { amount, currency: 'EUR' },
		booking_date: booking,
		value_date: booking,
		remittance_information: [label],
		credit_debit_indicator: cd,
		...extra
	}) as Transaction;

/**
 * Test categoriser: KRAKEN goes to epargne like categorize() (movement to/from oneself, outside the flows).
 */
const catOf = (t: Transaction): CategoryId => {
	const l = t.remittance_information[0]!;
	if (/SALAIRE/.test(l)) return 'revenus';
	if (/CARREFOUR|RESTO/.test(l)) return 'alimentation';
	if (/LOYER/.test(l)) return 'logement';
	if (/KRAKEN/.test(l)) return 'epargne';
	return 'autre';
};
const subOf = (t: Transaction) => (/RESTO/.test(t.remittance_information[0]!) ? 'restaurants' : null);

test('monthRange: consecutive months, across a year boundary', () => {
	assert.deepEqual(monthRange('2025-11', '2026-02'), ['2025-11', '2025-12', '2026-01', '2026-02']);
	assert.deepEqual(monthRange('2026-03', '2026-03'), ['2026-03']);
});

/**
 * Refunds are deducted; an empty month (February) is kept; wealth lines are
 * ignored; a Kraken withdrawal kept in the budget is not income; excluded from the
 * budget but « invested » (120 + 40 − 20). Also covers the last N months and the
 * empty case.
 */
test('monthlyAnalytics: net spending per category, income, savings, empty months, amount invested in Kraken', () => {
	const budget = [
		tx('SALAIRE ACME', '2026-01-28', '2500.00', 'CRDT'),
		tx('CB CARREFOUR', '2026-01-10', '120.00'),
		tx('CB RESTO', '2026-01-12', '40.00'),
		tx('CB CARREFOUR REMBOURSEMENT', '2026-01-15', '20.00', 'CRDT'),
		tx('LOYER', '2026-01-05', '900.00'),
		tx('SALAIRE ACME', '2026-03-28', '2500.00', 'CRDT'),
		tx('CB CARREFOUR', '2026-03-10', '200.00'),
		tx('KRAKEN VIREMENT ENTREE X', '2026-03-11', '500.00', 'CRDT', { account: 'kraken' }),
		tx('VIR SEPA PAYWARD KRAKEN WITHDRAWAL', '2026-03-12', '82000.00', 'CRDT')
	];
	const all = [...budget, tx('VIR INST GREGOIRE MARCHAND KRAKEN TX//A', '2026-03-11', '500.00')];
	const a = monthlyAnalytics(budget, all, catOf, subOf);
	assert.deepEqual(a.months, ['2026-01', '2026-02', '2026-03']);
	assert.deepEqual(a.byCategory.alimentation, [140, 0, 200]);
	assert.deepEqual(a.byCategory.logement, [900, 0, 0]);
	assert.deepEqual(a.bySub.restaurants, [40, 0, 0]);
	assert.deepEqual(a.income, [2500, 0, 2500]);
	assert.deepEqual(a.expenses, [1040, 0, 200]);
	assert.deepEqual(a.savings, [1460, 0, 2300]);
	assert.deepEqual(a.savingsRate, [58.4, null, 92]);
	assert.deepEqual(a.invested, [0, 0, 500]);
	assert.deepEqual(monthlyAnalytics(budget, all, catOf, subOf, 2).months, ['2026-02', '2026-03']);
	assert.deepEqual(monthlyAnalytics([], [], catOf, subOf).months, []);
});

test('movingAverage / pctChange / seriesStats', () => {
	assert.deepEqual(movingAverage([10, 20, 30, 40], 3), [10, 15, 20, 30]);
	assert.equal(pctChange(120, 100), 20);
	assert.equal(pctChange(50, 100), -50);
	assert.equal(pctChange(10, 0), null);
	const s = seriesStats([100, -50, 300]);
	assert.equal(s.mean, 116.67);
	assert.equal(s.total, 350);
	assert.deepEqual(s.best, { index: 2, value: 300 });
	assert.deepEqual(s.worst, { index: 1, value: -50 });
});

test('pourquoi ce mois : trois catégories les plus loin de leur médiane', () => {
	const series = {
		alimentation: [300, 320, 310, 500, 305],
		voiture: [100, 100, 100, 20, 100],
		loisirs: [50, 60, 55, 58, 52],
		sante: [0, 0, 0, 40, 0],
		energie: [80, 80, 80, 70, 80]
	};
	const d = monthDrivers(series, 3, [0, 1, 2, 3, 4]);
	assert.deepEqual(
		d.map((x) => [x.id, x.delta]),
		[
			['alimentation', 192.5],
			['voiture', -80],
			['sante', 40]
		],
		'median of the other complete months, largest gap first, small gaps out'
	);
	assert.equal(d[0]!.median, 307.5);
	assert.deepEqual(monthDrivers(series, 3, [0, 1, 3]), [], 'needs three reference months');
	assert.deepEqual(monthDrivers({ a: [10, 12, 11, 14] }, 3, [0, 1, 2]), [], 'gaps under 10 € left out');
});

test('mois retenus pour l’épargne : partiels, vides et sans revenu à part', () => {
	const r = savingsMonths(
		{ months: ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05'], income: [2000, 0, 0, 2100, 900], expenses: [1500, 0, 1200, 1800, 400] },
		[4]
	);
	assert.deepEqual(r, { kept: [0, 3], noIncome: [2] });
});
