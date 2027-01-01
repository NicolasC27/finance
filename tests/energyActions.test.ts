import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionHolds, sanitizeActions, standbyEffect } from '../src/lib/energyActions.ts';

const lows = (from: number, n: number, w: number): [string, number][] => Array.from({ length: n }, (_, i) => [`2026-11-${String(from + i).padStart(2, '0')}`, w]);
const action = { at: '2026-11-03', text: 'Veille', baseline: 150 };

test('standbyEffect: waits for three nights after the tick', () => {
	assert.deepEqual(standbyEffect(action, [...lows(1, 3, 150), ...lows(4, 2, 100)], 0.2), { kind: 'wait', nights: 1 });
});

test('standbyEffect: measures the drop over the days since the tick', () => {
	const e = standbyEffect(action, [...lows(1, 3, 150), ...lows(4, 10, 100)], 0.2);
	assert.equal(e?.kind, 'saved');
	if (e?.kind !== 'saved') return;
	assert.equal(e.watts, 50);
	assert.equal(e.days, 10);
	assert.equal(Math.round(e.euros * 100) / 100, 2.4);
});

test('standbyEffect: no effect under the noise, nothing without baseline or price', () => {
	assert.equal(standbyEffect(action, lows(4, 5, 148), 0.2)?.kind, 'none');
	assert.equal(standbyEffect({ ...action, baseline: null }, lows(4, 5, 100), 0.2), null);
	assert.equal(standbyEffect(action, lows(4, 5, 100), null), null);
});

test('sanitizeActions: keeps valid ticks only', () => {
	assert.deepEqual(sanitizeActions({ a: { at: '2026-11-03', text: 'x', baseline: 12 }, b: { at: 'nope', text: 'y' }, c: { at: '2026-11-03', text: 'z', baseline: -1 } }), {
		a: { at: '2026-11-03', text: 'x', baseline: 12 },
		c: { at: '2026-11-03', text: 'z', baseline: null }
	});
});

test('actionHolds: a tick hides its insight for 60 days only', () => {
	const tick = { at: '2026-10-01', text: 'Veille', baseline: 150 };
	assert.equal(actionHolds(tick, '2026-11-30'), true);
	assert.equal(actionHolds(tick, '2026-12-01'), false);
	assert.equal(actionHolds(undefined, '2026-10-02'), false);
});
