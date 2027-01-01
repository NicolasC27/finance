import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daysLeftInYear, fiscalPhase, yearEndLevers } from '../src/lib/taxMoment';

test('fiscalPhase: the income year, then the return, the notice and the settlement of the year after', () => {
	assert.equal(fiscalPhase(2026, '2025-12-31'), 'before');
	assert.equal(fiscalPhase(2026, '2026-03-15'), 'rate');
	assert.equal(fiscalPhase(2026, '2026-10-31'), 'rate');
	assert.equal(fiscalPhase(2026, '2026-11-01'), 'yearEnd');
	assert.equal(fiscalPhase(2026, '2026-12-31'), 'yearEnd');
	assert.equal(fiscalPhase(2026, '2027-02-10'), 'wait');
	assert.equal(fiscalPhase(2026, '2027-04-01'), 'return');
	assert.equal(fiscalPhase(2026, '2027-06-30'), 'return');
	assert.equal(fiscalPhase(2026, '2027-08-02'), 'notice');
	assert.equal(fiscalPhase(2026, '2027-09-01'), 'settlement');
	assert.equal(fiscalPhase(2026, '2028-01-01'), 'over');
});

test('yearEndLevers: only what has data behind it and room left', () => {
	const none = { per: null, homeHelp: { operations: 0, cost: 0, cap: 12000 }, crypto: null };
	assert.deepEqual(yearEndLevers(none), []);
	assert.deepEqual(yearEndLevers({ ...none, per: { amount: 9629.4, rate: 30, saved: 2889.6 } }), [{ id: 'per', amount: 9629, rate: 30, saved: 2890 }]);
	assert.deepEqual(yearEndLevers({ ...none, per: { amount: 4000, rate: 11, saved: 440 } }), [], 'tranche à 11 % : pas de PER mis en avant');
	assert.deepEqual(yearEndLevers({ ...none, homeHelp: { operations: 12, cost: 8600, cap: 12000 } }), [{ id: 'homeHelp', amount: 3400 }]);
	assert.deepEqual(yearEndLevers({ ...none, homeHelp: { operations: 30, cost: 12500, cap: 12000 } }), [], 'plafond atteint');
	assert.deepEqual(yearEndLevers({ ...none, homeHelp: { operations: 0, cost: 0, cap: 12000 } }), [], 'aucun paiement cette année');
	assert.deepEqual(yearEndLevers({ ...none, crypto: { exempt: true, proceeds: 238.4, threshold: 305 } }), [{ id: 'crypto', amount: 66 }]);
	assert.deepEqual(yearEndLevers({ ...none, crypto: { exempt: false, proceeds: 900, threshold: 305 } }), [], 'seuil déjà dépassé');
	assert.deepEqual(yearEndLevers({ ...none, crypto: { exempt: true, proceeds: 300, threshold: 305 } }), [], 'moins de 20 € de marge');
});

test('daysLeftInYear: to 31 December, today not counted', () => {
	assert.equal(daysLeftInYear('2026-11-10'), 51);
	assert.equal(daysLeftInYear('2026-12-31'), 0);
	assert.equal(daysLeftInYear('2028-02-28'), 307, 'année bissextile');
});
