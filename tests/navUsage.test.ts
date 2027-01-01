import assert from 'node:assert/strict';
import test from 'node:test';
import { bumpUsage } from '../src/lib/navUsage.ts';

test('a first visit starts the count', () => {
	assert.deepEqual(bumpUsage(null, '/budget', '2026-11'), { month: '2026-11', counts: { '/budget': 1 } });
});

test('visits add up within a month', () => {
	const u = bumpUsage({ month: '2026-11', counts: { '/budget': 3 } }, '/budget', '2026-11');
	assert.equal(u.counts['/budget'], 4);
});

test('a new month halves older visits and drops the faded ones', () => {
	const u = bumpUsage({ month: '2026-10', counts: { '/budget': 6, '/crypto': 1 } }, '/maison', '2026-11');
	assert.deepEqual(u, { month: '2026-11', counts: { '/budget': 3, '/maison': 1 } });
});
