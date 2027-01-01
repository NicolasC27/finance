import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nightLows, rangeStandby, standbyDrift, standbyWatts } from '../src/lib/standby';
import { addDays } from '../src/lib/linky';

const day = (night: number, rest = 800) => Array.from({ length: 48 }, (_, i) => (i < 12 ? (i === 5 ? night : night + 100) : rest));

function nights(values: number[], last = '2026-10-26') {
	const curve: Record<string, number[]> = {};
	values.forEach((w, i) => (curve[addDays(last, i - values.length + 1)] = day(w)));
	return curve;
}

test('the night low is the lowest half hour from 0 h to 6 h, incomplete nights left out', () => {
	const curve = { '2026-10-01': day(120), '2026-10-02': [...day(90).slice(0, 3), -1, ...day(90).slice(4)], '2026-10-03': [...day(130).slice(0, 12), ...Array(36).fill(-1)] };
	assert.deepEqual(nightLows(curve), [
		['2026-10-01', 120],
		['2026-10-03', 130]
	]);
});

test('standby averages the last 30 nights, none under a week', () => {
	const lows = nightLows(nights([...Array(10).fill(500), ...Array(30).fill(100)]));
	assert.deepEqual(standbyWatts(lows), { watts: 100, nights: 30 });
	assert.equal(standbyWatts(nightLows(nights([100, 100, 100]))), null);
});

test('a step of the last nights is a drift, dated from its first night', () => {
	const lows = nightLows(nights([...Array(30).fill(120), 121, 119, 160, 162, 158, 161, 160]));
	const d = standbyDrift(lows)!;
	assert.ok(d);
	assert.equal(d.since, '2026-10-22');
	assert.equal(Math.round(d.before), 120);
	assert.equal(Math.round(d.rise), 29);
});

test('noise, a small rise on a large standby, or too few nights is no drift', () => {
	assert.equal(standbyDrift(nightLows(nights([...Array(30).fill(120), 130, 110, 125, 118, 131, 122, 128]))), null);
	assert.equal(standbyDrift(nightLows(nights([...Array(30).fill(400), ...Array(7).fill(440)]))), null);
	assert.equal(standbyDrift(nightLows(nights([...Array(10).fill(120), ...Array(7).fill(200)]))), null);
	assert.ok(standbyDrift(nightLows(nights([...Array(30).fill(400), ...Array(7).fill(470)]))));
});

test('standby of a range is the mean of its night lows, none under a week', () => {
	const lows = nightLows(nights([500, 100, 110, 120, 130, 140, 150, 160, 900]));
	const from = addDays('2026-10-26', -7);
	assert.deepEqual(rangeStandby(lows, from, addDays('2026-10-26', -1)), { watts: 130, nights: 7 });
	assert.equal(rangeStandby(lows, from, addDays('2026-10-26', -3)), null);
	assert.deepEqual(rangeStandby(lows, from, addDays('2026-10-26', -3), 3), { watts: 120, nights: 5 });
});
