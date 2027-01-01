import { test } from 'node:test';
import assert from 'node:assert/strict';
import { averageBudget, budgetText, dragBudget, goalShift, groupEnvelopes, magnetize, MAX_BUDGET, parseBudgetInput, proposeBudgets, replayBudget, rulerMarks, stepBudget, transferDelta, visibleNotches } from '../src/lib/envelopeInput';

test('a budget field reads exact amounts, with cents, spaces and the euro sign', () => {
	assert.equal(parseBudgetInput('120', 0), 120);
	assert.equal(parseBudgetInput('120,50', 0), 120.5);
	assert.equal(parseBudgetInput('1 200 €', 0), 1200);
	assert.equal(parseBudgetInput('.5', 0), 0.5);
});

test('a leading sign is relative to the current budget and never goes below zero', () => {
	assert.equal(parseBudgetInput('+50', 120), 170);
	assert.equal(parseBudgetInput('-20', 120), 100);
	assert.equal(parseBudgetInput('−20', 120), 100);
	assert.equal(parseBudgetInput('-500', 120), 0);
});

test('an empty field removes the budget, anything else is refused', () => {
	assert.equal(parseBudgetInput('', 120), 0);
	assert.equal(parseBudgetInput('  ', 120), 0);
	assert.equal(parseBudgetInput('abc', 120), null);
	assert.equal(parseBudgetInput('12,5,3', 120), null);
	assert.equal(parseBudgetInput('+', 120), null);
});

test('a budget is capped', () => {
	assert.equal(parseBudgetInput('9999999', 0), MAX_BUDGET);
});

test('amounts are written back without useless cents, and no budget is an empty field', () => {
	assert.equal(budgetText(0), '');
	assert.equal(budgetText(120), '120');
	assert.equal(budgetText(120.5), '120,5');
});

test('arrows land on round values', () => {
	assert.equal(stepBudget(123, 1, false), 130);
	assert.equal(stepBudget(123, -1, false), 120);
	assert.equal(stepBudget(120, 1, false), 130);
	assert.equal(stepBudget(120, -1, false), 110);
	assert.equal(stepBudget(120, 1, true), 150);
	assert.equal(stepBudget(120, -1, true), 100);
	assert.equal(stepBudget(5, -1, false), 0);
	assert.equal(stepBudget(0, -1, false), 0);
});

test('the average needs three months and rounds up to 10 €', () => {
	assert.equal(averageBudget([100, 200]), null);
	assert.equal(averageBudget([0, 0, 0]), null);
	assert.equal(averageBudget([100, 110, 121]), 120);
	assert.equal(averageBudget([100, 100, 100]), 100);
});

test('everyday envelopes come first and an empty group is left out', () => {
	const items = [{ id: 'logement' }, { id: 'alimentation' }, { id: 'loisirs' }];
	assert.deepEqual(groupEnvelopes(items, new Set(['alimentation', 'loisirs'])).map((g) => [g.id, g.items.map((i) => i.id)]), [['daily', ['alimentation', 'loisirs']], ['other', ['logement']]]);
	assert.deepEqual(groupEnvelopes(items, new Set()).map((g) => g.id), ['other']);
});

test('the ruler moves one euro per pixel and stays within its bounds', () => {
	assert.equal(dragBudget(650, 55), 705);
	assert.equal(dragBudget(650, -55.4), 595);
	assert.equal(dragBudget(10, -50), 0);
	assert.equal(dragBudget(MAX_BUDGET, 50), MAX_BUDGET);
});

test('a notch takes the value within 2 € and the nearest one wins', () => {
	const magnets = [{ amount: 530, label: 'moyenne' }, { amount: 534, label: 'mois dernier' }];
	assert.deepEqual(magnetize(528, magnets), { value: 530, magnet: magnets[0] });
	assert.equal(magnetize(533, magnets).magnet?.label, 'mois dernier');
	assert.deepEqual(magnetize(527, magnets), { value: 527, magnet: null });
	assert.deepEqual(magnetize(527, []), { value: 527, magnet: null });
});

test('ruler marks are every 10 €, numbered every 50 €, never below zero', () => {
	const marks = rulerMarks(23, 40);
	assert.deepEqual(marks.map((m) => m.amount), [0, 10, 20, 30, 40, 50, 60]);
	assert.equal(marks.find((m) => m.amount === 30)?.x, 7);
	assert.deepEqual(marks.filter((m) => m.major).map((m) => m.amount), [0, 50]);
});

test('notches stay clear of the readout, of the ruler edges and of each other', () => {
	const m = (amount: number, label: string) => ({ amount, label });
	assert.deepEqual(visibleNotches([m(510, 'a'), m(620, 'b'), m(640, 'c'), m(900, 'd')], 500, 200).map((n) => n.label), ['b']);
});

test('the replay says which of the last months an amount would have held', () => {
	assert.deepEqual(replayBudget([100, 200, 300, 150], 200), { months: [true, true, false, true], held: 3 });
	assert.equal(replayBudget([100, 200], 200), null);
});

test('a transfer cannot take more than the other envelope holds', () => {
	assert.equal(transferDelta(80, 50), 50);
	assert.equal(transferDelta(30, 50), 30);
	assert.equal(transferDelta(-80, 50), -80);
});

test('an envelope change moves a goal by what it adds to the median saving', () => {
	assert.deepEqual(goalShift(1000, [100, 100, 100, 100], -100), { before: 10, after: 5, gained: 5 });
	assert.deepEqual(goalShift(1000, [100, 100, 100, 100], 50), { before: 10, after: 20, gained: -10 });
	assert.equal(goalShift(1000, [100, 100, 100], -100), null);
	assert.equal(goalShift(1000, [0, 0, 0, 0], -100), null);
	assert.equal(goalShift(1000, [100, 100, 100, 100], 100), null);
	assert.equal(goalShift(0, [100, 100, 100, 100], -100), null);
});

const row = (id: string, trend: number[], daily: boolean, current = 0) => ({ id, trend, daily, current });

test('budgets are proposed at their average', () => {
	assert.deepEqual(proposeBudgets([row('a', [100, 100, 100], true), row('b', [500, 500, 500], false)], null), { a: 100, b: 500 });
});

test('over the ceiling only the everyday envelopes shrink, to half at most', () => {
	assert.deepEqual(proposeBudgets([row('a', [200, 200, 200], true), row('b', [500, 500, 500], false)], 600), { a: 100, b: 500 });
	assert.deepEqual(proposeBudgets([row('a', [200, 200, 200], true), row('b', [500, 500, 500], false)], 100), { a: 100, b: 500 });
	assert.deepEqual(proposeBudgets([row('a', [200, 200, 200], true), row('b', [500, 500, 500], false)], 650), { a: 150, b: 500 });
});

test('a line without history or already at its amount is left out, but its budget counts', () => {
	assert.deepEqual(proposeBudgets([row('a', [], true, 300), row('b', [500, 500, 500], false, 500), row('c', [200, 200, 200], true)], 1000), { c: 200 });
	assert.deepEqual(proposeBudgets([row('a', [], false, 400), row('c', [200, 200, 200], true)], 500), { c: 100 });
});
