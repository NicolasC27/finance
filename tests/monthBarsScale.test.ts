import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barScale, clampToScale, clipped } from '../src/lib/monthBarsScale';

test('a running month does not stretch the scale', () => {
	const scale = barScale([-500, -900, 300, 4000], [], [3]);
	assert.deepEqual(scale, { min: -900, max: 300 });
	assert.equal(clampToScale(4000, scale), 300);
	assert.equal(clipped(4000, scale), true);
	assert.equal(clipped(-500, scale), false);
});

test('zero and the second series stay in the range', () => {
	assert.deepEqual(barScale([200, 400], [600], []), { min: 0, max: 600 });
	assert.deepEqual(barScale([-200, -400], [], []), { min: -400, max: 0 });
});

test('only partial months: the range covers them', () => {
	assert.deepEqual(barScale([1200], [], [0]), { min: 0, max: 1200 });
});
