import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dailyCosts, dayGlance, essentials, regulDueInMonth, settlementPath } from '../src/lib/energyGlance.ts';
import type { Reading } from '../src/lib/linky.ts';

const days = (end: string, whs: number[]): Reading[] => whs.map((wh, i) => [new Date(Date.parse(`${end}T12:00:00Z`) - (whs.length - 1 - i) * 86_400_000).toISOString().slice(0, 10), wh]);

test('glance: latest day × price, subscription apart, its week with gaps', () => {
	const r = days('2026-10-26', [8000, 9000, 10000, 12000, 9000, 11000, 10000, 15000]).filter(([d]) => d !== '2026-10-22');
	const g = dayGlance(r, '2026-10-27', { kwh: 0.2, monthly: 36.5 })!;
	assert.equal(g.day, '2026-10-26');
	assert.equal(g.kwh, 15);
	assert.equal(g.euros, 3);
	assert.equal(Math.round(g.subscription! * 100), 120);
	assert.deepEqual(g.week, [9, 10, null, 9, 11, 10, 15]);
	assert.equal(g.weekMean, 64 / 6);
});

test('glance: no price gives kWh only; a stale or future day is not shown', () => {
	const r = days('2026-10-25', [5000, 6000]);
	assert.equal(dayGlance(r, '2026-10-27', null)!.euros, null);
	assert.equal(dayGlance(r, '2026-10-27', { kwh: 0.1, monthly: 0 })!.subscription, null);
	assert.equal(dayGlance(r, '2026-10-30', null), null);
	assert.equal(dayGlance(days('2026-10-27', [5000]), '2026-10-27', null), null);
	assert.equal(dayGlance([], '2026-10-27', null), null);
});

test('daily costs: each energy priced apart, missing readings and prices left null', () => {
	const rows = dailyCosts(days('2026-10-26', [10000, 20000]), days('2026-10-26', [5000]), { gas: 0.1, elec: 0.2 }, '2026-10-27', 3);
	assert.deepEqual(rows, [
		{ day: '2026-10-25', gas: 1, elec: null },
		{ day: '2026-10-26', gas: 2, elec: 1 },
		{ day: '2026-10-27', gas: null, elec: null }
	]);
	assert.equal(dailyCosts(days('2026-10-26', [10000]), [], { gas: null, elec: 0.2 }, '2026-10-26', 1)[0]!.gas, null);
});

test('essentials: latest complete day, its gap to the week before, the month so far', () => {
	const elec = days('2026-10-27', Array.from({ length: 40 }, (_, i) => (i === 39 ? 99000 : i === 38 ? 12000 : 10000)));
	const gas = days('2026-10-26', Array.from({ length: 39 }, () => 20000));
	const rows = dailyCosts(gas, elec, { gas: 0.1, elec: 0.2 }, '2026-10-27', 30);
	const e = essentials(rows, { gas: true, elec: true }, '2026-10-28')!;
	assert.equal(e.day, '2026-10-26');
	assert.equal(Math.round(e.elec! * 100), 240);
	assert.equal(e.gas, 2);
	assert.equal(Math.round(e.total * 100), 440);
	assert.equal(e.usual, 4);
	assert.equal(Math.round(e.change! * 100), 10);
	assert.equal(e.month.days, 26);
	assert.equal(Math.round(e.month.total * 100), 10440);
	assert.equal(essentials(rows, { gas: false, elec: true }, '2026-10-28')!.day, '2026-10-27');
	assert.equal(essentials(rows, { gas: true, elec: true }, '2026-11-05'), null);
	assert.equal(essentials(rows, { gas: false, elec: false }, '2026-10-28'), null);
});

test('regulDueInMonth: the derived day when it is in the month set, else the debit day of its next occurrence', () => {
	assert.equal(regulDueInMonth(6, '2026-10-31', '2027-06-12', 5), '2027-06-12');
	assert.equal(regulDueInMonth(6, '2026-10-31', '2027-03-12', 5), '2027-06-05');
	assert.equal(regulDueInMonth(12, '2026-10-31', null, null), '2026-12-01');
	assert.equal(regulDueInMonth(2, '2026-10-31', null, 31), '2027-02-28');
});

test('regulDueInMonth: the current month stays this year until its debit day, then moves to next year', () => {
	assert.equal(regulDueInMonth(10, '2026-10-20', null, 5), '2027-10-05');
	assert.equal(regulDueInMonth(10, '2026-10-02', null, 5), '2026-10-05');
	assert.equal(regulDueInMonth(10, '2026-10-02', '2025-10-08', 5), '2026-10-05');
});

test('settlementPath: cost of the read days less the instalment, added up from the contract year start', () => {
	const daily: [string, number][] = [
		['2026-01-31', 9000],
		...Array.from({ length: 28 }, (_, i): [string, number] => [`2026-02-${String(i + 1).padStart(2, '0')}`, 10000]),
		...Array.from({ length: 31 }, (_, i): [string, number] => [`2026-03-${String(i + 1).padStart(2, '0')}`, 5000])
	];
	const path = settlementPath(['2026-01', '2026-02', '2026-03', '2026-04'], daily, '2026-02-01', 0.2, 14, () => 70);
	assert.equal(path[0], null);
	assert.ok(Math.abs(path[1]! - (280 * 0.2 + 14 - 70)) < 1e-9);
	assert.ok(Math.abs(path[2]! - (path[1]! + 155 * 0.2 + 14 - 70)) < 1e-9);
	assert.equal(path[3], null);
});

test('settlementPath: the month read so far counts half its subscription and its whole instalment', () => {
	const daily = Array.from({ length: 15 }, (_, i): [string, number] => [`2026-04-${String(i + 1).padStart(2, '0')}`, 2000]);
	const [april] = settlementPath(['2026-04'], daily, '2026-04-01', 0.25, 12, () => 60);
	assert.ok(Math.abs(april! - (30 * 0.25 + 12 / 2 - 60)) < 1e-9);
});

test('settlementPath: a month without readings still takes its instalment and subscription', () => {
	const daily: [string, number][] = [
		['2026-01-31', 10000],
		['2026-03-01', 10000]
	];
	const [jan, feb, mar] = settlementPath(['2026-01', '2026-02', '2026-03'], daily, '2026-01-16', 0.2, 31, (m) => (m === '2026-02' ? 0 : 70));
	assert.ok(Math.abs(jan! - (10 * 0.2 + 16 - 70)) < 1e-9);
	assert.ok(Math.abs(feb! - (jan! + 31)) < 1e-9);
	assert.ok(Math.abs(mar! - (feb! + 10 * 0.2 + 1 - 70)) < 1e-9);
});
