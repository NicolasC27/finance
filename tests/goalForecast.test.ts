import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forecastGoal, monthKeyAfter, monthsUntil, mulberry32, MIN_HISTORY } from '../src/lib/goalForecast';

/** Savings goals reached « around April 2027, 8 chances in 10 » (#237). */

test('too little history says nothing', () => {
	assert.equal(forecastGoal(1000, [300, 300, 300]), null);
	assert.equal(MIN_HISTORY, 4);
});

test('a seeded draw is reproducible and ordered', () => {
	const history = [200, 350, 120, 400, -50, 310];
	const a = forecastGoal(1500, history, { rng: mulberry32(7) })!;
	const b = forecastGoal(1500, history, { rng: mulberry32(7) })!;
	assert.deepEqual([a.p10, a.p50, a.p90, a.reached], [b.p10, b.p50, b.p90, b.reached]);
	assert.ok(a.p10 <= a.p50 && a.p50 <= a.p90);
	assert.ok(a.p10 >= 4 && a.p90 <= 12, `${a.p10}..${a.p90}`);
	assert.equal(a.reached, 1);
	assert.equal(a.basis, 6);
	assert.equal(a.median, 255);
	assert.ok(a.chanceWithin(a.p50) >= 0.5);
	assert.ok(a.chanceWithin(a.p10) <= a.chanceWithin(a.p90));
	assert.equal(a.chanceWithin(0), 0);
});

test('a steady saver has one date', () => {
	const f = forecastGoal(1000, [250, 250, 250, 250], { rng: mulberry32(1), runs: 200 })!;
	assert.deepEqual([f.p10, f.p50, f.p90], [4, 4, 4]);
	assert.equal(f.chanceWithin(3), 0);
	assert.equal(f.chanceWithin(4), 1);
});

test('a goal already reached is reached now with certainty', () => {
	const f = forecastGoal(0, [100, 100, 100, 100], { rng: mulberry32(1) })!;
	assert.deepEqual([f.p10, f.p50, f.p90, f.reached], [0, 0, 0, 1]);
	assert.equal(f.chanceWithin(1), 1);
});

test('a negative savings history never reaches the target', () => {
	const f = forecastGoal(500, [-100, -50, -200, -20, -80], { rng: mulberry32(3), runs: 300, horizon: 60 })!;
	assert.equal(f.reached, 0);
	assert.equal(f.p50, Infinity);
	assert.equal(f.chanceWithin(60), 0);
	assert.equal(f.median, -80);
});

test('a mixed history reaches the target in some runs only', () => {
	const f = forecastGoal(600, [300, -300, 300, -300, 50], { rng: mulberry32(11), runs: 500, horizon: 24 })!;
	assert.ok(f.reached > 0 && f.reached < 1, String(f.reached));
	assert.ok(f.p10 < Infinity);
});

test('month helpers', () => {
	assert.equal(monthsUntil('2026-11-02', '2027-04-01'), 5);
	assert.equal(monthsUntil('2026-11-02', '2026-11-30'), 0);
	assert.equal(monthsUntil('2026-11-02', '2025-01-01'), 0);
	assert.equal(monthKeyAfter('2026-11-02', 5), '2027-04');
	assert.equal(monthKeyAfter('2026-11-02', 0), '2026-11');
	assert.equal(monthKeyAfter('2026-11-02', 14), '2028-01');
});
