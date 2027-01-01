import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCurve } from '../src/lib/linky.ts';
import { addPlugReadings } from '../src/lib/meross.ts';

process.env.TZ = 'Europe/Paris';

test('load curve: on the autumn clock change the repeated half hours add up', () => {
	const points = [];
	for (let h = 0; h < 24; h++)
		for (const m of [0, 30]) {
			const end = h * 60 + m + 30;
			const at = `2026-10-25 ${String(Math.floor(end / 60) % 24).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}:00`;
			points.push({ date: end === 1440 ? '2026-10-26 00:00:00' : at, value: 200 });
			if (h === 2) points.push({ date: at, value: 100 });
		}
	const day = parseCurve({ interval_reading: points })['2026-10-25']!;
	assert.equal(day.length, 48);
	assert.deepEqual(day.slice(3, 7), [200, 300, 300, 200]);
	assert.equal(day.reduce((s, w) => s + w, 0) / 2000, 4.9);
});

test('load curve: a repeated point outside the autumn clock change replaces the first', () => {
	const points = [
		{ date: '2026-10-20 02:30:00', value: 200 },
		{ date: '2026-10-20 02:30:00', value: 120 },
		{ date: '2026-10-25 08:30:00', value: 300 },
		{ date: '2026-10-25 08:30:00', value: 250 }
	];
	const curve = parseCurve({ interval_reading: points });
	assert.equal(curve['2026-10-20']![4], 120);
	assert.equal(curve['2026-10-25']![16], 250);
});

test('plug log: the two local 2 h–3 h of the autumn clock change both count', () => {
	const start = Date.parse('2026-10-24T22:00:00Z');
	const readings = Array.from({ length: 48 }, (_, i) => ({ uuid: 'p', at: start + i * 5 * 60_000, watts: 100, volts: null, amps: null, on: true, days: [] }));
	const log = addPlugReadings({}, readings, start + 4 * 3_600_000);
	const row = log.p!.hh['2026-10-25']!;
	assert.deepEqual(row.slice(0, 6), [100, 100, 100, 100, 200, 200]);
});
