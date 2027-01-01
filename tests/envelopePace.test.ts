import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthPace, paceMark, PACE_ENVELOPES, variableTotals } from '../src/lib/envelopePace';
import { dueByMonthEnd, type ScheduleItem } from '../src/lib/schedule';
import type { CategoryId } from '../src/lib/types';

const VARIABLE = new Set<CategoryId>(['alimentation', 'loisirs', 'transport', 'autre']);
const BUDGETS: Partial<Record<CategoryId, number>> = { alimentation: 400, loisirs: 150, transport: 50, autre: 0, logement: 900 };
const spent = (entries: [CategoryId, number][]) => new Map<CategoryId, number>(entries);

test('pace envelopes: everyday variable spending, never the car (loan and insurance) nor fixed charges', () => {
	assert.deepEqual([...PACE_ENVELOPES].sort(), ['alimentation', 'autre', 'loisirs', 'transport']);
});

test('variable totals: fixed envelopes ignored, a refund lowers the spending', () => {
	assert.deepEqual(variableTotals(BUDGETS, spent([['alimentation', 120], ['loisirs', -20], ['logement', 900]]), VARIABLE), { budget: 600, spent: 100 });
});

test('running month with fresh data: what is left over the days left, today included, rounded down', () => {
	const pace = monthPace({ month: '2026-11', today: '2026-11-12', lastDataIso: '2026-11-11', budgets: BUDGETS, spent: spent([['alimentation', 180], ['loisirs', 40]]), variable: VARIABLE });
	assert.deepEqual(pace, { kind: 'allowance', perDay: 20, left: 380, daysLeft: 19, lastDay: 30, lastDate: '2026-11-30' });
});

test('running month: an overrun leaves 0 €/day, never a negative pace', () => {
	const pace = monthPace({ month: '2026-11', today: '2026-11-20', lastDataIso: '2026-11-20', budgets: BUDGETS, spent: spent([['alimentation', 650]]), variable: VARIABLE });
	assert.equal(pace?.kind, 'allowance');
	assert.equal(pace?.perDay, 0);
});

test('running month: old data or no variable budget gives nothing', () => {
	const base = { month: '2026-11', today: '2026-11-20', budgets: BUDGETS, spent: spent([]), variable: VARIABLE };
	assert.equal(monthPace({ ...base, lastDataIso: '2026-11-02' }), null);
	assert.equal(monthPace({ ...base, lastDataIso: '' }), null);
	assert.equal(monthPace({ ...base, lastDataIso: '2026-11-19', budgets: { logement: 900 } }), null);
});

test('finished month fully covered: real daily average of the variable spending', () => {
	const pace = monthPace({ month: '2026-09', today: '2026-11-01', lastDataIso: '2026-10-28', budgets: BUDGETS, spent: spent([['alimentation', 500], ['loisirs', 100], ['logement', 900]]), variable: VARIABLE });
	assert.deepEqual(pace, { kind: 'average', perDay: 20, spent: 600, days: 30 });
});

test('finished month cut by the data, future month: nothing', () => {
	const base = { today: '2026-11-01', lastDataIso: '2026-10-03', budgets: BUDGETS, spent: spent([['alimentation', 50]]), variable: VARIABLE };
	assert.equal(monthPace({ ...base, month: '2026-10' }), null);
	assert.equal(monthPace({ ...base, month: '2026-12' }), null);
	assert.equal(monthPace({ ...base, month: 'bad' }), null);
});

test('pace mark: budget share of the days gone, clamped to the month', () => {
	assert.equal(paceMark(300, 10, 30), 100);
	assert.equal(paceMark(300, 40, 30), 300);
	assert.equal(paceMark(0, 10, 30), 0);
});

test('due by month end: known amounts of debits, loans, taxes and the car until the last day, doubtful ones out', () => {
	const item = (id: string, date: string, kind: ScheduleItem['kind'], extra: Partial<ScheduleItem> = {}): ScheduleItem => ({ id, date, kind, label: id, amount: 10, href: '/echeancier', ...extra });
	const items = [
		item('a', '2026-11-12', 'debit'),
		item('b', '2026-11-30', 'loan'),
		item('c', '2026-12-01', 'debit'),
		item('d', '2026-11-15', 'savings'),
		item('e', '2026-11-16', 'debit', { confidence: 'faible' }),
		item('f', '2026-11-17', 'tax', { amount: undefined }),
		item('g', '2026-11-11', 'debit')
	];
	assert.deepEqual(dueByMonthEnd(items, '2026-11-12').map((i) => i.id), ['a', 'b']);
});
