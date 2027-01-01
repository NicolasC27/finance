import { test } from 'node:test';
import assert from 'node:assert/strict';
import { availableBudgets, earliestSince, envelopeCarry, monthsBefore, nextMonth } from '../src/lib/envelopeCarry';

/** Rolling envelopes and sinking funds (#236). */

const spent = (table: Record<string, number>) => (m: string) => table[m] ?? 0;

test('monthly, no setting or a month before the start: budget alone, nothing carried', () => {
	const c = envelopeCarry(undefined, 150, '2026-10', spent({ '2026-09': 999 }));
	assert.equal(c.mode, 'monthly');
	assert.equal(c.carry, 0);
	assert.equal(c.available, 150);
	assert.equal(c.months, 0);
	const before = envelopeCarry({ mode: 'rolling', since: '2026-11' }, 150, '2026-10', spent({}));
	assert.equal(before.mode, 'monthly');
	assert.equal(before.available, 150);
});

test('rolling carries what is left across several months, months without data count as unspent', () => {
	const setting = { mode: 'rolling' as const, since: '2026-07' };
	const table = { '2026-07': 100, '2026-08': 160, '2026-10': 30 };
	const sept = envelopeCarry(setting, 150, '2026-09', spent(table));
	assert.equal(sept.months, 2);
	assert.equal(sept.carry, 40);
	assert.equal(sept.available, 190);
	const nov = envelopeCarry(setting, 150, '2026-11', spent(table));
	assert.equal(nov.months, 4);
	assert.equal(nov.spentBefore, 290);
	assert.equal(nov.carry, 310);
	assert.equal(nov.available, 460);
});

test('rolling carries an overspend as a negative amount (the red arrow)', () => {
	const c = envelopeCarry({ mode: 'rolling', since: '2026-09' }, 100, '2026-10', spent({ '2026-09': 180 }));
	assert.equal(c.carry, -80);
	assert.equal(c.available, 20);
	const deeper = envelopeCarry({ mode: 'rolling', since: '2026-09' }, 100, '2026-11', spent({ '2026-09': 180, '2026-10': 150 }));
	assert.equal(deeper.carry, -130);
	assert.equal(deeper.available, -30);
});

test('pot accumulates the monthly amount and a big spend draws from the pile', () => {
	const setting = { mode: 'pot' as const, since: '2026-01' };
	const table = { '2026-08': 1200 };
	const aug = envelopeCarry(setting, 150, '2026-08', spent(table));
	assert.equal(aug.mode, 'pot');
	assert.equal(aug.accumulated, 1200);
	assert.equal(aug.available, 1200);
	assert.equal(aug.carry, 1050);
	const sept = envelopeCarry(setting, 150, '2026-09', spent(table));
	assert.equal(sept.available, 150);
	assert.equal(sept.carry, 0);
	assert.equal(sept.accumulated, 1350);
});

test('a refund in a carried month gives the envelope back its money', () => {
	const c = envelopeCarry({ mode: 'rolling', since: '2026-09' }, 100, '2026-10', spent({ '2026-09': -25 }));
	assert.equal(c.carry, 125);
});

test('the first carried month starts from the budget alone', () => {
	const c = envelopeCarry({ mode: 'pot', since: '2026-10' }, 150, '2026-10', spent({ '2026-09': 500 }));
	assert.equal(c.months, 0);
	assert.equal(c.carry, 0);
	assert.equal(c.available, 150);
	assert.equal(c.since, '2026-10');
});

test('availableBudgets applies the carry only to carrying envelopes and skips empty budgets', () => {
	const budgets = { alimentation: 420, vacances: 150, loisirs: 0 } as Record<string, number>;
	const settings = { vacances: { mode: 'pot' as const, since: '2026-06' } };
	const table: Record<string, number> = { '2026-07': 50 };
	const out = availableBudgets(budgets, settings, '2026-10', (id, m) => (id === 'vacances' ? (table[m] ?? 0) : 999));
	assert.deepEqual(out, { alimentation: 420, vacances: 150 * 5 - 50 });
});

test('month helpers', () => {
	assert.equal(nextMonth('2026-12'), '2027-01');
	assert.deepEqual(monthsBefore('2026-11', '2027-02'), ['2026-11', '2026-12', '2027-01']);
	assert.deepEqual(monthsBefore('2026-11', '2026-11'), []);
	assert.deepEqual(monthsBefore('bad', '2026-11'), []);
	assert.equal(earliestSince({ a: { mode: 'monthly', since: '2020-01' }, b: { mode: 'pot', since: '2026-03' }, c: { mode: 'rolling', since: '2026-01' } }), '2026-01');
	assert.equal(earliestSince({}), null);
});
