import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anySensitive, beforePay, dayPosition, debitsByDay, nextPayDate, type DebitSource, type IncomeSource } from '../src/lib/payday';

const income = (o: Partial<IncomeSource>): IncomeSource => ({
	kind: 'credit',
	categoryId: 'revenus',
	active: true,
	confidence: 'haute',
	cadence: 'mensuelle',
	amount: 2500,
	nextDate: '2026-11-28',
	label: 'Salaire',
	...o
});

const debit = (id: string, date: string, amount: number | undefined, confidence?: DebitSource['confidence']): DebitSource => ({ id, date, label: id, amount, confidence });

test('next pay: the largest regular monthly income of « revenus »', () => {
	const pay = nextPayDate([income({ label: 'Allocation', amount: 300, nextDate: '2026-11-05' }), income({ label: 'Salaire', amount: 2500 })], '2026-11-01');
	assert.deepEqual(pay, { date: '2026-11-28', label: 'Salaire', amount: 2500 });
});

test('next pay: stopped, irregular, non-monthly, debit or other categories are not a pay', () => {
	const today = '2026-11-01';
	assert.equal(nextPayDate([income({ active: false })], today), null);
	assert.equal(nextPayDate([income({ confidence: 'faible' })], today), null);
	assert.equal(nextPayDate([income({ cadence: 'trimestrielle' })], today), null);
	assert.equal(nextPayDate([income({ kind: 'debit' })], today), null);
	assert.equal(nextPayDate([income({ categoryId: 'epargne' })], today), null);
	assert.equal(nextPayDate([], today), null);
	assert.equal(nextPayDate([income({ confidence: 'moyenne' })], today)?.date, '2026-11-28');
});

test('next pay: a date already gone by moves to the next month, clamped to a short month, the same day stays', () => {
	assert.equal(nextPayDate([income({ nextDate: '2026-10-28' })], '2026-11-01')?.date, '2026-11-28');
	assert.equal(nextPayDate([income({ nextDate: '2026-11-01' })], '2026-11-01')?.date, '2026-11-01');
	assert.equal(nextPayDate([income({ nextDate: '2026-01-31' })], '2026-02-10')?.date, '2026-02-28');
});

test('before pay: reliable debits up to the pay day, the uncertain ones set apart', () => {
	const pay = { date: '2026-11-28', label: 'Salaire', amount: 2500 };
	const plan = beforePay(
		1500,
		[
			debit('rent', '2026-11-05', 780),
			debit('phone', '2026-11-08', 15.99, 'haute'),
			debit('gym', '2026-11-10', 30, 'faible'),
			debit('car', '2026-11-28', 189.4),
			debit('later', '2026-11-29', 50),
			debit('past', '2026-10-31', 20),
			debit('goal', '2026-11-15', undefined)
		],
		'2026-11-01',
		pay
	);
	assert.equal(plan.days, 27);
	assert.deepEqual(plan.debits.map((d) => d.id), ['rent', 'phone', 'car']);
	assert.equal(plan.total, 985.39);
	assert.equal(plan.left, 514.61);
	assert.deepEqual(plan.doubtful.map((d) => d.id), ['gym']);
});

test('before pay: no debit leaves the balance whole, a short balance goes negative', () => {
	const pay = { date: '2026-11-03', label: 'Salaire', amount: 2500 };
	assert.equal(beforePay(200, [], '2026-11-01', pay).left, 200);
	assert.equal(beforePay(200, [debit('rent', '2026-11-02', 780)], '2026-11-01', pay).left, -580);
});

test('before pay: one notch per day, placed between today and the pay day', () => {
	const plan = beforePay(1000, [debit('a', '2026-11-05', 10), debit('b', '2026-11-05', 30), debit('c', '2026-11-11', 5)], '2026-11-01', { date: '2026-11-21', label: 'Salaire', amount: 2500 });
	const days = debitsByDay(plan.debits);
	assert.deepEqual(days.map((d) => [d.date, d.total, d.debits.length]), [['2026-11-05', 40, 2], ['2026-11-11', 5, 1]]);
	assert.equal(dayPosition(plan, '2026-11-01'), 0);
	assert.equal(dayPosition(plan, '2026-11-11'), 0.5);
	assert.equal(dayPosition(plan, '2026-11-21'), 1);
	assert.equal(dayPosition({ from: '2026-11-01', days: 0 }, '2026-11-01'), 1);
});

test('before pay: a late debit still to leave counts, marked late, once; a sensitive one masks the total', () => {
	const pay = { date: '2026-11-28', label: 'Salaire', amount: 2500 };
	const late: DebitSource = { ...debit('box:2026-10-21', '2026-10-21', 30), overdue: true };
	const loan: DebitSource = { ...debit('loan', '2026-11-05', 150), sensitive: true };
	const plan = beforePay(1000, [late, debit('past', '2026-10-31', 20), loan, late], '2026-11-01', pay);
	assert.deepEqual(plan.debits.map((d) => [d.id, !!d.late]), [['box:2026-10-21', true], ['loan', false]]);
	assert.equal(plan.left, 820);
	assert.equal(anySensitive(plan.debits), true);
	assert.equal(anySensitive(plan.debits.slice(0, 1)), false);
});
