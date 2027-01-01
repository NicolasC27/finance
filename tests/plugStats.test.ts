import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays } from '../src/lib/linky.ts';
import { costByTemp, plugDayUse, runStats, yearCost } from '../src/lib/plugStats.ts';

const TODAY = '2026-07-20';
const row = (on: number, w = 800) => Array.from({ length: 48 }, (_, i) => (i < on ? w : 5));

test('runStats: hours and power while on over the covered days only', () => {
	const hh: Record<string, number[]> = {};
	for (let k = 1; k <= 6; k++) hh[addDays(TODAY, -k)] = row(6);
	hh[addDays(TODAY, -7)] = Array.from({ length: 48 }, () => -1);
	const s = runStats({ r: [], hh, d: {} }, TODAY)!;
	assert.equal(s.days, 6);
	assert.equal(s.hoursPerDay, 3);
	assert.equal(s.wattsOn, 800);
	assert.equal(runStats({ r: [], hh: { [addDays(TODAY, -1)]: row(4) }, d: {} }, TODAY), null);
});

test('yearCost: days of this year before today at the price', () => {
	const d = { '2025-12-31': 9000, '2026-01-02': 2000, '2026-07-19': 3000, [TODAY]: 5000 };
	assert.deepEqual(yearCost({ r: [], hh: {}, d }, TODAY, 0.2), { euros: 1, days: 2, first: '2026-01-02' });
	assert.equal(yearCost({ r: [], hh: {}, d: {} }, TODAY, 0.2), null);
});

test('costByTemp: € per day by outdoor band with three days or more', () => {
	const d: Record<string, number> = {};
	const temps: Record<string, number> = {};
	for (let k = 1; k <= 3; k++) {
		d[addDays(TODAY, -k)] = 6000;
		temps[addDays(TODAY, -k)] = 30;
		d[addDays(TODAY, -k - 3)] = 1000;
		temps[addDays(TODAY, -k - 3)] = 22;
	}
	d[addDays(TODAY, -10)] = 0;
	temps[addDays(TODAY, -10)] = 10;
	assert.deepEqual(costByTemp({ r: [], hh: {}, d }, temps, TODAY, 0.2).map((b) => ({ ...b, euros: Math.round(b.euros * 100) / 100 })), [
		{ from: 20, to: 24, euros: 0.2, days: 3 },
		{ from: 28, to: Infinity, euros: 1.2, days: 3 }
	]);
});

test('plugDayUse: every logged half hour, the daily count for the energy, listed plugs only', () => {
	const day = addDays(TODAY, -1);
	const covered = { r: [], hh: { [day]: Array.from({ length: 48 }, (_, i) => (i === 41 ? 810 : i < 4 ? -1 : 10)) }, d: { [day]: 1000 } };
	const countOnly = { r: [], hh: {}, d: { [day]: 2000 } };
	const partial = { r: [], hh: { [day]: Array.from({ length: 48 }, (_, i) => (i < 10 ? 400 : -1)) }, d: {} };
	const gone = { r: [], hh: { [day]: Array.from({ length: 48 }, () => 900) }, d: { [day]: 9000 } };
	const log = { a: covered, b: countOnly, c: partial, gone };
	const use = plugDayUse(log, [{ uuid: 'a', name: 'A' }, { uuid: 'b', name: 'B' }, { uuid: 'c', name: 'C' }], day)!;
	assert.equal(use.slots![41], 810);
	assert.equal(use.slots![0], 400);
	assert.equal(use.slots![20], 10);
	assert.equal(Math.round(use.kwh * 1000), 1000 + 2000 + 2000);
	assert.equal(plugDayUse(log, [{ uuid: 'a', name: 'A' }], addDays(TODAY, -9)), null);
	assert.deepEqual(use.by.map((p) => [p.name, Math.round(p.kwh * 1000)]), [['A', 1000], ['B', 2000], ['C', 2000]]);
});
