import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatPeriodLong, inPeriod, isCurrentPeriod, nextPeriodKey, payBoundary, payDateIn, periodDayIndex, periodDays, periodEnded, periodFor, periodKeyOf, periodOfKey, periodPhrase, periodRange, periodStartsAfter, periodsEndingAt, prevPeriodKey, usualPayDay, type PayAnchor } from '../src/lib/period';
import { formatMonth } from '../src/lib/format';
import { daysInMonth, monthCutoffDay, monthTotals } from '../src/lib/totals';
import { isMonthClosed, isPartialMonth } from '../src/lib/freshness';
import { monthPace } from '../src/lib/envelopePace';
import type { Transaction } from '../src/lib/types';

const day29: PayAnchor = { day: 29 };

test('calendar mode: keys, bounds and labels are the plain month, untouched', () => {
	assert.equal(periodKeyOf('2026-10-15', 'calendar', day29), '2026-10');
	assert.deepEqual(periodOfKey('2026-10'), { key: '2026-10', start: '2026-10-01', end: '2026-10-31', label: 'Octobre 2026', shortLabel: 'oct. 2026', mode: 'calendar' });
	assert.equal(inPeriod('2026-10', '2026-10-31'), true);
	assert.equal(inPeriod('2026-10', '2026-11-01'), false);
	assert.equal(periodDays('2026-02'), 28);
	assert.equal(periodDayIndex('2026-10', '2026-10-07'), 7);
	assert.equal(nextPeriodKey('2026-12', 'calendar', day29), '2027-01');
	assert.equal(prevPeriodKey('2026-01', 'calendar', day29), '2025-12');
	assert.deepEqual(periodRange('2026-11', '2027-02', 'calendar', day29), ['2026-11', '2026-12', '2027-01', '2027-02']);
	assert.equal(formatMonth('2026-07'), 'Juillet 2026');
	assert.equal(isMonthClosed('', '2026-11-02'), false);
});

test('expected pay day: clamped to the month, a weekend moved to the Friday before', () => {
	assert.equal(payDateIn('2026-10', 29), '2026-10-29');
	assert.equal(payDateIn('2026-11', 29), '2026-11-27');
	assert.equal(payDateIn('2026-11', 28), '2026-11-27');
	assert.equal(payDateIn('2026-02', 31), '2026-02-27');
	assert.equal(payDateIn('2026-01', 31), '2026-01-30');
});

test('pay period of a day: from the pay before it to the day before the next pay', () => {
	const p = periodFor('2026-11-02', 'payday', day29);
	assert.equal(p.key, '2026-10-29_2026-11-26');
	assert.equal(p.label, 'Paie du 29 oct.');
	assert.equal(p.shortLabel, '29 oct. → 26 nov.');
	assert.equal(p.mode, 'payday');
	assert.equal(periodKeyOf('2026-10-29', 'payday', day29), '2026-10-29_2026-11-26');
	assert.equal(periodKeyOf('2026-10-28', 'payday', day29), '2026-09-29_2026-10-28');
	assert.equal(periodDays('2026-10-29_2026-11-26'), 29);
	assert.equal(periodDayIndex('2026-10-29_2026-11-26', '2026-11-02'), 5);
	assert.equal(formatMonth('2026-10-29_2026-11-26'), 'Paie du 29 oct.');
	assert.equal(formatPeriodLong('2026-10-29_2026-11-26'), 'Paie du 29 oct. 2026');
});

test('pay on the 31st: short months and weekends keep the periods contiguous', () => {
	const a: PayAnchor = { day: 31 };
	assert.equal(periodKeyOf('2026-02-10', 'payday', a), '2026-01-30_2026-02-26');
	assert.equal(nextPeriodKey('2026-01-30_2026-02-26', 'payday', a), '2026-02-27_2026-03-30');
	const keys = periodRange('2025-12-31_2026-01-29', '2026-03-31_2026-04-29', 'payday', a);
	assert.deepEqual(keys, ['2025-12-31_2026-01-29', '2026-01-30_2026-02-26', '2026-02-27_2026-03-30', '2026-03-31_2026-04-29']);
	for (let i = 1; i < keys.length; i++) assert.equal(prevPeriodKey(keys[i]!, 'payday', a), keys[i - 1]);
});

test('observed pays are the boundaries; a month without pay extends the period before it', () => {
	const seen: PayAnchor = { day: 29, dates: ['2026-07-30', '2026-09-29', '2026-10-29'] };
	assert.equal(payBoundary('2026-08', seen), null);
	assert.equal(payBoundary('2026-09', seen), '2026-09-29');
	assert.equal(payBoundary('2026-11', seen), '2026-11-27');
	assert.equal(periodKeyOf('2026-08-15', 'payday', seen), '2026-07-30_2026-09-28');
	assert.equal(periodKeyOf('2026-09-29', 'payday', seen), '2026-09-29_2026-10-28');
	assert.equal(periodKeyOf('2026-11-02', 'payday', seen), '2026-10-29_2026-11-26');
	assert.deepEqual(periodsEndingAt('2026-10-29_2026-11-26', 3, 'payday', seen), ['2026-07-30_2026-09-28', '2026-09-29_2026-10-28', '2026-10-29_2026-11-26']);
	assert.equal(usualPayDay(seen.dates!), 29);
	assert.equal(usualPayDay([]), null);
});

test('switching modes back and forth: the same day always lands in one period per mode', () => {
	const iso = '2026-10-15';
	const cal = periodKeyOf(iso, 'calendar', day29);
	const pay = periodKeyOf(iso, 'payday', day29);
	assert.equal(cal, '2026-10');
	assert.equal(pay, '2026-09-29_2026-10-28');
	assert.equal(periodKeyOf(iso, 'calendar', day29), cal);
	assert.equal(inPeriod(pay, iso) && inPeriod(cal, iso), true);
	assert.equal(periodOfKey(cal).start, '2026-10-01');
	assert.equal(periodOfKey(pay).start, '2026-09-29');
});

test('running, over, ahead: the rules read the kind from the key', () => {
	const key = '2026-10-29_2026-11-26';
	assert.equal(isCurrentPeriod(key, '2026-11-02'), true);
	assert.equal(isCurrentPeriod(key, '2026-11-27'), false);
	assert.equal(periodEnded(key, '2026-11-26'), false);
	assert.equal(periodEnded(key, '2026-11-27'), true);
	assert.equal(periodStartsAfter(key, '2026-10-28'), true);
	assert.equal(periodStartsAfter(key, '2026-10-29'), false);
	assert.equal(isMonthClosed(key, '2026-12-01'), true);
	assert.equal(periodPhrase('2026-10', false, () => 'octobre'), 'en octobre');
	assert.equal(periodPhrase(key, false, () => ''), 'depuis la paie du 29 oct.');
	assert.equal(periodPhrase(key, true, () => ''), 'sur la paie du 29 oct.');
});

const tx = (date: string, amount: number, label = 'LIDL'): Transaction => ({
	transaction_amount: { amount: Math.abs(amount).toFixed(2), currency: 'EUR' },
	booking_date: date,
	value_date: date,
	remittance_information: [label],
	credit_debit_indicator: amount >= 0 ? 'CRDT' : 'DBIT'
});

test('totals, cut-off, partial month and pace take a pay period like a month', () => {
	const key = '2026-10-29_2026-11-26';
	const txs = [tx('2026-10-28', -50), tx('2026-10-29', -20), tx('2026-11-02', -30), tx('2026-11-27', -99)];
	const t = monthTotals(txs, key, () => 'alimentation');
	assert.equal(t.expenses, 50);
	assert.equal(monthTotals(txs, key, () => 'alimentation', 1).expenses, 20);
	assert.equal(daysInMonth(key), 29);
	assert.equal(monthCutoffDay(key, '2026-11-02', '2026-11-02'), 5);
	assert.equal(monthCutoffDay(key, '2026-11-26', '2026-12-05'), null);
	assert.equal(isPartialMonth(key, '2026-11-02', '2026-11-02'), true);
	assert.equal(isPartialMonth('2026-09-29_2026-10-28', '2026-11-02', '2026-11-02'), false);
	const pace = monthPace({ month: key, today: '2026-11-02', lastDataIso: '2026-11-02', budgets: { alimentation: 290 }, spent: new Map([['alimentation', 50]]), variable: new Set(['alimentation']) });
	assert.equal(pace?.kind, 'allowance');
	if (pace?.kind === 'allowance') {
		assert.equal(pace.daysLeft, 25);
		assert.equal(pace.perDay, 9);
		assert.equal(pace.lastDate, '2026-11-26');
		assert.equal(pace.lastDay, 26);
	}
});

test('pay periods: a pay moved before the month start opens its period; a mid-month credit does not', () => {
	const day1: PayAnchor = { day: 1 };
	assert.equal(payDateIn('2026-11', 1), '2026-10-30');
	assert.equal(periodKeyOf('2026-10-31', 'payday', day1), '2026-10-30_2026-11-30');
	assert.equal(periodKeyOf('2026-10-29', 'payday', day1), '2026-10-01_2026-10-29');
	assert.equal(isCurrentPeriod(periodKeyOf('2026-10-31', 'payday', day1), '2026-10-31'), true);
	const early: PayAnchor = { day: 1, dates: ['2026-09-01', '2026-10-01', '2026-10-30', '2026-12-01'] };
	assert.equal(periodKeyOf('2026-11-15', 'payday', early), '2026-10-30_2026-11-30');
	const bonus: PayAnchor = { day: 28, dates: ['2026-09-28', '2026-10-05', '2026-10-28'] };
	assert.equal(periodKeyOf('2026-10-10', 'payday', bonus), '2026-09-28_2026-10-27');
});
