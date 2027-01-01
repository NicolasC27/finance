import { test } from 'node:test';
import assert from 'node:assert/strict';
import { axisTicks, liquidityLadder, nearestIndex, notableJumps, pastWindow, shiftIsoMonths, type TimelineDay } from '../src/lib/wealthTimeline.ts';

const day = (iso: string, total: number): TimelineDay => ({ iso, total, bank: total, savings: 0, crypto: 0, tax: 0 });

test('a month shift keeps the end of shorter months valid', () => {
	assert.equal(shiftIsoMonths('2026-11-09', -6), '2026-05-09');
	assert.equal(shiftIsoMonths('2026-03-31', -1), '2026-02-28');
	assert.equal(shiftIsoMonths('2026-01-15', -12), '2025-01-15');
});

test('the range keeps its days and never less than two', () => {
	const days = [day('2025-01-01', 1), day('2026-01-01', 2), day('2026-06-01', 3), day('2026-11-09', 4)];
	assert.deepEqual(pastWindow(days, 'all').length, 4);
	assert.deepEqual(pastWindow(days, '1a').map((d) => d.total), [2, 3, 4]);
	assert.deepEqual(pastWindow(days, '6m').map((d) => d.total), [3, 4]);
	assert.equal(pastWindow([day('2026-01-01', 1), day('2026-11-09', 4)], '6m').length, 2);
});

const days = [day('2026-01-01', 10000), day('2026-01-02', 10010), day('2026-01-03', 100010), day('2026-01-04', 97010), day('2026-01-05', 96000)];

test('a step is explained by one transaction of at least 80 percent', () => {
	const jumps = notableJumps(days, [{ iso: '2026-01-03', amount: 90000, label: 'Virement' }, { iso: '2026-01-04', amount: -2300, label: 'Trop petit' }]);
	assert.deepEqual(jumps, [{ iso: '2026-01-03', delta: 90000, label: 'Virement' }]);
});

test('a step without a matching transaction gets no label', () => {
	assert.deepEqual(notableJumps(days, [{ iso: '2026-01-03', amount: -90000, label: 'Sens opposé' }]), []);
	assert.deepEqual(notableJumps(days, []), []);
});

test('a transaction that comes back every month is not a story', () => {
	const pay = (iso: string) => ({ iso, amount: 90000, label: 'Salaire' });
	assert.deepEqual(notableJumps(days, [pay('2026-01-03'), pay('2025-12-03'), pay('2025-11-03')]), []);
	assert.equal(notableJumps(days, [pay('2026-01-03'), pay('2025-12-03')]).length, 1);
});

test('small moves are ignored and the largest steps are kept in date order', () => {
	const many = [day('2026-01-01', 0), day('2026-01-02', 1000), day('2026-01-03', 4000), day('2026-01-04', 12000), day('2026-01-05', 12100)];
	const txs = [{ iso: '2026-01-02', amount: 1000, label: 'a' }, { iso: '2026-01-03', amount: 3000, label: 'b' }, { iso: '2026-01-04', amount: 8000, label: 'c' }, { iso: '2026-01-05', amount: 100, label: 'd' }];
	assert.deepEqual(notableJumps(many, txs, 2).map((j) => j.label), ['b', 'c']);
});

test('the nearest index and axis ticks', () => {
	assert.equal(nearestIndex([0, 10, 20], 12), 1);
	assert.deepEqual(axisTicks(0, 40000), [0, 20000, 40000]);
	assert.deepEqual(axisTicks(-5000, 10000, 3), [-5000, 0, 5000, 10000]);
});

const input = { netWorth: 39814.85, debts: -6979.12, taxProvision: 255.45, crypto: 11861.9, employeeSavings: 8600, natixisCash: 0, availability: [{ label: 'Retraite', key: 9999, amount: 5400 }, { label: '2029', key: 2029, amount: 3200 }] };

test('the staircase climbs by availability and ends on the net worth', () => {
	const rungs = liquidityLadder(input);
	assert.deepEqual(rungs.map((r) => r.id), ['now', 'crypto', 'year-2029', 'year-9999', 'debts', 'tax']);
	assert.equal(rungs[0]!.amount, 26587.52);
	assert.equal(rungs.at(-1)!.to, 39814.85);
	for (let k = 1; k < rungs.length; k++) assert.equal(rungs[k]!.from, rungs[k - 1]!.to);
});

test('employee savings without dates fall under not specified', () => {
	const rungs = liquidityLadder({ ...input, availability: [{ label: '2029', key: 2029, amount: 3200 }], natixisCash: 100, netWorth: 39914.85 });
	assert.equal(rungs.find((r) => r.id === 'unknown')!.amount, 5500);
	assert.equal(rungs.at(-1)!.to, 39914.85);
});

test('sources that are empty leave no rung', () => {
	const rungs = liquidityLadder({ netWorth: 1000, debts: 0, taxProvision: 0, crypto: 0, employeeSavings: 0, natixisCash: 0, availability: [] });
	assert.deepEqual(rungs.map((r) => [r.id, r.to]), [['now', 1000]]);
});
