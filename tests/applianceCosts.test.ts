import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applianceCosts } from '../src/lib/applianceCosts.ts';
import type { Reading } from '../src/lib/linky.ts';

const day = (i: number) => `2026-03-${String(i).padStart(2, '0')}`;
const series = (n: number, wh: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [day(i + 1), wh]));
const home: Reading[] = Array.from({ length: 20 }, (_, i) => [day(i + 1), 10_000]);
const round = (n: number | null) => (n === null ? null : Math.round(n * 1000) / 1000);

test('applianceCosts: prices complete days and gives the share of the home', () => {
	const [a] = applianceCosts([{ uuid: 'a', name: 'Bureau' }], { a: series(10, 1000) }, home, 0.2, '2026-03-20');
	assert.equal(a!.kwh, 10);
	assert.equal(a!.days, 10);
	assert.equal(round(a!.euros), 2);
	assert.equal(round(a!.perMonth), 6.088);
	assert.equal(round(a!.share), 0.1);
});

test('applianceCosts: drops today and plugs with too few days, sorts by daily use', () => {
	const plugs = [
		{ uuid: 'a', name: 'A' },
		{ uuid: 'b', name: 'B' },
		{ uuid: 'c', name: 'C' }
	];
	const out = applianceCosts(plugs, { a: series(8, 500), b: series(8, 2000), c: series(6, 9000) }, home, null, '2026-03-08');
	assert.deepEqual(
		out.map((x) => x.name),
		['B', 'A']
	);
	assert.equal(out[0]!.days, 7);
	assert.equal(out[0]!.euros, null);
});

test('applianceCosts: share unknown without enough home readings', () => {
	const [a] = applianceCosts([{ uuid: 'a', name: 'A' }], { a: series(10, 1000) }, home.slice(0, 3), 0.2, '2026-03-20');
	assert.equal(a!.share, null);
});
