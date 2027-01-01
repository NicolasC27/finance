import { test } from 'node:test';
import assert from 'node:assert/strict';
import { oldestRead, readsSummary } from '../src/lib/connectorReads';

test('readsSummary puts every account on one line', () => {
	const s = readsSummary([
		{ name: 'Swile', result: { state: 'ok', text: 'rien de nouveau' } },
		{ name: 'Wawashi', result: { state: 'ok', text: 'à jour · 5 dépenses' } }
	]);
	assert.equal(s.text, 'Swile : rien de nouveau · Wawashi : à jour · 5 dépenses');
	assert.equal(s.failed, false);
});

test('readsSummary flags a failed read and keeps its reason', () => {
	const s = readsSummary([
		{ name: 'Swile', result: { state: 'ok', text: '2 opérations nouvelles' } },
		{ name: 'Wawashi', result: { state: 'error', text: 'lecture impossible' } }
	]);
	assert.equal(s.failed, true);
	assert.match(s.text, /Wawashi : lecture impossible/);
});

test('oldestRead is the earliest time, null when an account was never read', () => {
	assert.equal(oldestRead([300, 100, 200]), 100);
	assert.equal(oldestRead([300, null]), null);
	assert.equal(oldestRead([]), null);
});
