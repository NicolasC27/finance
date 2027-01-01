import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.TZ = 'Europe/Paris';
const { sunTimes } = await import('../src/lib/sun');

const near = (actual: number, hours: number, minutes: number) => Math.abs(actual - (hours + minutes / 60)) < 5 / 60;

test('sunrise and sunset in Paris in local clock time match published tables within five minutes', () => {
	const autumn = sunTimes(new Date(2026, 9, 4, 12), 48.8566, 2.3522)!;
	assert.ok(near(autumn.rise, 7, 54) && near(autumn.set, 19, 23), JSON.stringify(autumn));
	const summer = sunTimes(new Date(2026, 5, 21, 12), 48.8566, 2.3522)!;
	assert.ok(near(summer.rise, 5, 47) && near(summer.set, 21, 58), JSON.stringify(summer));
	assert.equal(sunTimes(new Date(2026, 5, 21, 12), 80, 15), null);
});
