import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankInsights } from '../src/lib/energyInsights';

test('insights rank warnings first, then savings, larger stakes first', () => {
	const ranked = rankInsights([
		{ id: 'a', tone: 'info', text: 'a' },
		{ id: 'b', tone: 'good', text: 'b', euros: 20 },
		{ id: 'c', tone: 'warn', text: 'c', euros: 5 },
		{ id: 'd', tone: 'good', text: 'd', euros: 70 }
	]);
	assert.deepEqual(ranked.map((i) => i.id), ['c', 'd', 'b', 'a']);
});
