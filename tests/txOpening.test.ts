import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openingMonth, parseLastPeriod, parseTxOpening } from '../src/lib/txOpening';

test('openingMonth picks the running month, else the latest past month with operations', () => {
	assert.equal(openingMonth(['2026-09', '2026-10', '2026-11'], '2026-11'), '2026-11');
	assert.equal(openingMonth(['2026-08', '2026-09', '2026-10'], '2026-11'), '2026-10');
	assert.equal(openingMonth(['2026-10', '2026-12'], '2026-11'), '2026-10');
	assert.equal(openingMonth(['2027-01'], '2026-11'), '2027-01');
	assert.equal(openingMonth([], '2026-11'), null);
});

test('stored opening values are read defensively', () => {
	assert.equal(parseTxOpening('last'), 'last');
	assert.equal(parseTxOpening('whatever'), 'month');
	assert.equal(parseTxOpening(undefined), 'month');
	assert.deepEqual(parseLastPeriod({ from: '2026-10-01', to: '2026-10-31' }), { from: '2026-10-01', to: '2026-10-31' });
	assert.deepEqual(parseLastPeriod({ from: '', to: '' }), { from: '', to: '' });
	assert.equal(parseLastPeriod({ from: 'hier', to: '' }), null);
	assert.equal(parseLastPeriod(null), null);
});
