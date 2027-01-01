import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Transaction } from '../src/lib/types';
import { classifyCadence, detectRecurring } from '../src/lib/forecast';
import { buildSchedule, confirmedAmount, frenchHolidays, isBusinessDay, isNewSeries, monthlyCharges, nextBusinessDay, nominalDate, priceStep, recurringItems, rentItems, scheduleChanges, seriesDate, usualDayOfMonth, type ScheduleItem, type SeriesFact } from '../src/lib/schedule';

/** Échéancier redesign: business days, usual day of month, late debits, yearly cadence, « Ce qui change ». */

const tx = (label: string, date: string, amount: number): Transaction => ({
	transaction_amount: { amount: Math.abs(amount).toFixed(2), currency: 'EUR' },
	booking_date: date,
	value_date: date,
	remittance_information: [label],
	credit_debit_indicator: amount >= 0 ? 'CRDT' : 'DBIT'
});

test('business days: weekends and French public holidays move a debit to the next business day', () => {
	assert.equal(nextBusinessDay('2026-12-12'), '2026-12-14', 'Saturday → Monday');
	assert.equal(nextBusinessDay('2026-11-11'), '2026-11-12', 'Armistice');
	assert.equal(nextBusinessDay('2026-12-25'), '2026-12-28', 'Christmas on a Friday, then the weekend');
	assert.equal(nextBusinessDay('2026-11-10'), '2026-11-10', 'a business day stays');
	const h2027 = frenchHolidays(2027);
	assert.ok(h2027.has('2027-03-29'), 'Easter Monday 2027');
	assert.ok(h2027.has('2027-05-06'), 'Ascension 2027');
	assert.ok(h2027.has('2027-05-17'), 'Whit Monday 2027');
	assert.equal(h2027.size, 11);
	assert.equal(isBusinessDay('2027-03-29'), false);
	assert.equal(isBusinessDay('2027-03-30'), true);
});

test('usual day of month: the median day, read across a month end', () => {
	assert.equal(usualDayOfMonth(['2026-06-05', '2026-07-06', '2026-08-05', '2026-09-07', '2026-10-05']), 5);
	assert.equal(usualDayOfMonth(['2026-05-30', '2026-06-30', '2026-08-01', '2026-08-31', '2026-09-30']), 30);
	assert.equal(nominalDate('2026-11-02', 31), '2026-10-31', 'a 31st moved to Monday 2nd was due in October');
	assert.equal(nominalDate('2026-10-12', 15), '2026-10-15');
});

test('projection: from the usual day, a weekend shift of the last debit never moves the series', () => {
	assert.equal(seriesDate('2026-09-07', 5, 'mensuelle', 1), '2026-10-05', 'last one pushed to Monday 7th, next on the 5th');
	assert.equal(seriesDate('2026-09-07', 5, 'mensuelle', 2), '2026-11-05');
	assert.equal(seriesDate('2026-11-02', 31, 'mensuelle', 1), '2026-11-30');
	assert.equal(seriesDate('2026-03-16', 15, 'trimestrielle', 1), '2026-06-15');
	assert.equal(seriesDate('2025-12-01', 1, 'annuelle', 1), '2026-12-01');
	const items = recurringItems([{ key: 'GYM', label: 'Salle', amount: 30, cadence: 'mensuelle', nextDate: '', confidence: 'haute', lastDate: '2026-09-07', usualDay: 5, occurrences: 8 }], '2026-10-01', '2026-12-31');
	assert.deepEqual(items.map((i) => i.date), ['2026-10-05', '2026-11-05', '2026-12-07']);
	assert.deepEqual(items[0]!.seen, { amount: 30, date: '2026-09-07', count: 8 });
	assert.equal(items[0]!.series, 'debit:GYM');
});

test('projection: the debit already seen this month is part of it, marked done', () => {
	const items = recurringItems([{ key: 'TV', label: 'TV', amount: 9, cadence: 'mensuelle', nextDate: '', confidence: 'haute', lastDate: '2026-11-03', usualDay: 3 }], '2026-11-01', '2026-12-31');
	assert.deepEqual(items.map((i) => [i.date, !!i.done]), [['2026-11-03', true], ['2026-12-03', false]]);
});

test('overdue: an expected debit the statements cover and do not show is late, not pushed one cycle', () => {
	const src = [{ key: 'NET', label: 'Box', amount: 30, cadence: 'mensuelle' as const, nextDate: '', confidence: 'haute' as const, lastDate: '2026-09-21', usualDay: 21 }];
	const late = recurringItems(src, '2026-11-01', '2026-12-31', '2026-10-30');
	assert.deepEqual(late.map((i) => [i.date, !!i.overdue]), [['2026-10-21', true], ['2026-11-23', false], ['2026-12-21', false]]);
	const unknown = recurringItems(src, '2026-11-01', '2026-12-31', '2026-10-22');
	assert.ok(!unknown.some((i) => i.overdue), 'statements stop the day after: too early to tell');
	const merged = buildSchedule([late], '2026-11-01', '2026-12-31');
	assert.equal(merged.filter((i) => i.overdue).length, 1, 'kept by the merge whatever its date');
});

test('yearly cadence: three payments a year apart are detected, a loose habit is not', () => {
	assert.equal(classifyCadence(365), 'annuelle');
	assert.equal(classifyCadence(300), null);
	assert.equal(classifyCadence(30), 'mensuelle');
	const txs = [tx('PRLV SEPA ASSUR HABITAT', '2024-03-04', -180), tx('PRLV SEPA ASSUR HABITAT', '2025-03-03', -180), tx('PRLV SEPA ASSUR HABITAT', '2026-03-03', -186)];
	const [r] = detectRecurring(txs, undefined, '2026-11-01');
	assert.equal(r!.cadence, 'annuelle');
	assert.equal(r!.usualDay, 3);
	assert.equal(r!.lastAmount, 186);
	assert.equal(r!.nextDate, '2027-03-03');
	const [next] = recurringItems([{ key: r!.key, label: 'Assurance', amount: r!.lastAmount, cadence: r!.cadence, nextDate: r!.nextDate, confidence: r!.confidence, lastDate: r!.lastDate, usualDay: r!.usualDay! }], '2026-11-01', '2027-10-31');
	assert.equal(next!.date, '2027-03-03');
});

test('fixed debits: the last amount seen, not the regression forecast', () => {
	const txs = ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'].map((m, i) => tx('PRLV SEPA STREAM', `${m}-12`, -(10 + i)));
	const [r] = detectRecurring(txs, undefined, '2026-11-01');
	assert.equal(r!.lastAmount, 15);
	assert.notEqual(r!.amount, 15, 'the regression extrapolates beyond what was paid');
});

test('confirmedAmount: the last amount once seen twice in a row, else the median; scheduled debits use it', () => {
	assert.equal(confirmedAmount([13.49, 13.49, 13.49, 15.99, 15.99]), 15.99, 'new price confirmed');
	assert.equal(confirmedAmount([13.49, 13.49, 13.49, 6.75]), 13.49, 'a pro-rata last month is no new price');
	assert.equal(confirmedAmount([30, 30, 30, 30, 89]), 30, 'a one-off is no new price');
	assert.equal(confirmedAmount([20, 22]), 21);
	assert.equal(confirmedAmount([]), 0);
	const txs = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10'].map((m, i) => tx('PRLV SEPA BOX', `${m}-12`, i === 4 ? -12.5 : -30));
	const [r] = detectRecurring(txs, undefined, '2026-11-01');
	assert.deepEqual([r!.lastAmount, r!.currentAmount], [12.5, 30]);
	const [next] = recurringItems([{ key: r!.key, label: 'Box', amount: r!.currentAmount, lastAmount: r!.lastAmount, cadence: r!.cadence, nextDate: r!.nextDate, confidence: r!.confidence, lastDate: r!.lastDate, usualDay: r!.usualDay! }], '2026-11-01', '2026-12-31');
	assert.equal(next!.amount, 30);
	assert.equal(next!.seen!.amount, 12.5, '« dernier » stays the last amount seen');
});

test('priceStep: the old price twice, then the new one twice; a single odd amount is no step', () => {
	const occ = (amounts: number[]) => amounts.map((amount, i) => ({ date: `2026-0${i + 1}-10`, amount }));
	assert.deepEqual(priceStep(occ([13.49, 13.49, 13.49, 15.99, 15.99])), { from: 13.49, to: 15.99, since: '2026-04-10' });
	assert.equal(priceStep(occ([13.49, 13.49, 13.49, 15.99])), null);
	assert.equal(priceStep(occ([13.49, 13.49, 13.49, 13.49])), null);
	assert.equal(priceStep(occ([40, 55, 61, 61])), null, 'a variable bill has no old price');
});

test('monthlyCharges: each commitment once at its monthly equivalent, per group', () => {
	const rent = rentItems({ amount: 700, day: 3 }, '2026-11-01', '2027-01-31');
	const box = recurringItems([{ key: 'BOX', label: 'Box', amount: 30, cadence: 'mensuelle', nextDate: '', confidence: 'haute', lastDate: '2026-10-21', usualDay: 21, categoryId: 'abonnements' }], '2026-11-01', '2027-01-31');
	const yearly = recurringItems([{ key: 'ASSU', label: 'Assurance', amount: 120, cadence: 'annuelle', nextDate: '', confidence: 'haute', lastDate: '2026-03-03', usualDay: 3, categoryId: 'logement' }], '2026-11-01', '2027-10-31');
	const goal: ScheduleItem = { id: 'goal:x', date: '2026-12-01', kind: 'goal', label: 'Objectif', amount: 500, href: '/budget' };
	const { total, byGroup } = monthlyCharges([...rent, ...box, ...yearly, goal]);
	assert.equal(total, 740);
	assert.equal(byGroup.get('logement'), 710);
	assert.equal(byGroup.get('abonnements'), 30);
	assert.equal(byGroup.has('goal'), false);
});

test('scheduleChanges: only what breaks the usual month, late first', () => {
	const from = '2026-11-01';
	const to = '2027-10-31';
	const box = recurringItems([{ key: 'BOX', label: 'Box', amount: 30, cadence: 'mensuelle', nextDate: '', confidence: 'haute', lastDate: '2026-09-21', usualDay: 21 }], '2026-11-01', to, '2026-10-30');
	const yearly = recurringItems([{ key: 'ASSU', label: 'Assurance', amount: 120, cadence: 'annuelle', nextDate: '', confidence: 'haute', lastDate: '2026-03-03', usualDay: 3 }], from, to);
	const tax: ScheduleItem = { id: 'tax:2025', date: '2026-11-25', kind: 'tax', label: "Solde de l'impôt", amount: 400, href: '/patrimoine' };
	const fact = (over: Partial<SeriesFact>): SeriesFact => ({ series: 'debit:X', label: 'X', kind: 'debit', cadence: 'mensuelle', amount: 10, firstDate: '2025-01-05', lastDate: '2026-10-05', occurrences: 20, active: true, ...over });
	const facts = [
		fact({ series: 'debit:NEW', label: 'Nouveau', firstDate: '2026-08-14' }),
		fact({ series: 'debit:UP', label: 'Hausse', amount: 15.99, priceStep: { from: 13.49, to: 15.99, since: '2026-09-15' } }),
		fact({ series: 'debit:OLD', label: 'Arrêté', active: false, lastDate: '2026-08-02' }),
		fact({ series: 'debit:GONE', label: 'Ancien', active: false, lastDate: '2026-01-02' }),
		fact({ series: 'debit:SAME', label: 'Pareil' })
	];
	const changes = scheduleChanges(buildSchedule([box, yearly, [tax]], from, to), facts, from, to);
	assert.deepEqual(
		changes.map((c) => [c.kind, c.item.label, c.item.date]),
		[
			['overdue', 'Box', '2026-10-21'],
			['ended', 'Arrêté', '2026-08-02'],
			['new', 'Nouveau', '2026-08-14'],
			['price', 'Hausse', '2026-09-15'],
			['oneoff', "Solde de l'impôt", '2026-11-25'],
			['yearly', 'Assurance', '2027-03-03']
		]
	);
	assert.equal(changes.find((c) => c.kind === 'price')!.was, 13.49);
});

test('scheduleChanges: « nouveau » means first seen within about three months, never a quarterly or yearly series', () => {
	const from = '2026-11-01';
	const fact = (over: Partial<SeriesFact>): SeriesFact => ({ series: `debit:${over.label}`, label: 'X', kind: 'debit', cadence: 'mensuelle', amount: 10, firstDate: '2026-08-14', lastDate: '2026-10-14', occurrences: 3, active: true, ...over });
	const facts = [
		fact({ label: 'Mensuel' }),
		fact({ label: 'Ancien mensuel', firstDate: '2026-06-01', occurrences: 6 }),
		fact({ label: 'Hebdo', cadence: 'hebdomadaire', firstDate: '2026-09-01', occurrences: 9 }),
		fact({ label: 'Trimestriel', cadence: 'trimestrielle', firstDate: '2026-04-10' }),
		fact({ label: 'Annuel', cadence: 'annuelle', firstDate: '2024-11-10', lastDate: '2026-11-10' })
	];
	assert.deepEqual(scheduleChanges([], facts, from, '2027-10-31').filter((c) => c.kind === 'new').map((c) => c.item.label), ['Mensuel', 'Hebdo']);
	assert.equal(isNewSeries({ cadence: 'mensuelle', firstDate: '2026-07-29' }, from), true);
	assert.equal(isNewSeries({ cadence: 'mensuelle', firstDate: '2026-07-20' }, from), false);
});

test('scheduleChanges: a quarterly series is listed once, its next dates kept for the tooltip', () => {
	const water = recurringItems([{ key: 'EAU', label: 'Eau', amount: 35, cadence: 'trimestrielle', nextDate: '', confidence: 'haute', lastDate: '2026-10-15', usualDay: 15 }], '2026-11-01', '2027-10-31');
	const changes = scheduleChanges(water, [], '2026-11-01', '2027-10-31');
	assert.equal(changes.length, 1);
	assert.equal(changes[0]!.kind, 'quarterly');
	assert.equal(changes[0]!.item.date, '2027-01-15');
	assert.deepEqual(changes[0]!.later, ['2027-04-15', '2027-07-15', '2027-10-15']);
});
