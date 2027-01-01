import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BAND_WEEKS, calendarBands, calendarYears, contractYearStart, mondayOf, niceCeil, rangeOutline, scaleBottom, scaleTop, stepOf, weekdayOf, weekendLift, yearBand } from '../src/lib/energyCalendar';
import { addDays, type Reading } from '../src/lib/linky';

const days = (from: string, n: number, wh: (i: number) => number): Reading[] => Array.from({ length: n }, (_, i) => [addDays(from, i), wh(i)]);

test('weekdays start on Monday', () => {
	assert.equal(weekdayOf('2026-10-26'), 0);
	assert.equal(weekdayOf('2026-11-01'), 6);
	assert.equal(mondayOf('2026-11-01'), '2026-10-26');
	assert.equal(mondayOf('2026-10-26'), '2026-10-26');
});

test('bands of 52 weeks end with the latest week, 364 days apart, as far back as the readings go', () => {
	const readings = days('2024-03-01', 800, () => 8000);
	const last = readings.at(-1)![0];
	const bands = calendarBands(readings, readings[0]![0], last, 3);
	assert.equal(bands.length, 3);
	assert.equal(bands[0]!.end, addDays(last, 1));
	assert.equal(bands[0]!.cells.at(-1)!.day, last);
	assert.equal(bands[0]!.cells.at(-1)!.col, BAND_WEEKS - 1);
	assert.equal(weekdayOf(bands[0]!.start), 0);
	assert.equal(bands[1]!.start, addDays(bands[0]!.start, -364));
	assert.equal(bands[1]!.cells.length, 364);
	const c = bands[1]!.cells[10]!;
	assert.deepEqual([c.col, c.row], [1, 3]);
	assert.equal(bands[2]!.cells[0]!.wh, null, 'days before the first reading stay blank');
	assert.equal(bands[0]!.weekdays[0], 8);
	assert.equal(calendarBands(readings, readings[0]![0], last, 2).length, 2);
	assert.equal(calendarBands(readings.slice(-30), readings.at(-30)![0], last, 3).length, 1);
	assert.deepEqual(calendarBands([], '', '', 3), []);
});

test('the colour scale tops at a round 98th percentile; steps are linear from zero', () => {
	assert.equal(niceCeil(17.3), 20);
	assert.equal(niceCeil(2.1), 2.5);
	assert.equal(niceCeil(55), 60);
	assert.equal(niceCeil(0), 1);
	const kwh = [...Array.from({ length: 99 }, (_, i) => i / 5), 400];
	assert.equal(scaleTop(kwh), 20);
	assert.equal(stepOf(0, 20), 0);
	assert.equal(stepOf(4.1, 20), 1);
	assert.equal(stepOf(19.9, 20), 4);
	assert.equal(stepOf(400, 20), 4);
});

test('the period outline follows the weeks inside a band and is clipped to it', () => {
	const band = { start: '2026-01-05', end: '2026-03-02' };
	assert.deepEqual(rangeOutline(band, '2026-01-07', '2026-01-09'), [
		[0, 2],
		[1, 2],
		[1, 5],
		[0, 5]
	]);
	assert.deepEqual(rangeOutline(band, '2026-01-07', '2026-01-20'), [
		[0, 2],
		[1, 2],
		[1, 0],
		[3, 0],
		[3, 2],
		[2, 2],
		[2, 7],
		[0, 7]
	]);
	assert.deepEqual(rangeOutline(band, '2025-12-01', '2026-01-05')?.slice(0, 2), [
		[0, 0],
		[1, 0]
	]);
	assert.equal(rangeOutline(band, '2026-03-02', '2026-03-31'), null);
});

test('weekend days against weekdays', () => {
	const readings = days('2026-01-05', 28, (i) => (i % 7 >= 5 ? 12000 : 10000));
	const lift = weekendLift(readings, '2026-01-01', '2026-01-31');
	assert.equal(lift?.weekday, 10);
	assert.equal(lift?.weekend, 12);
	assert.equal(Math.round(lift!.change * 100), 20);
	assert.equal(weekendLift(readings.slice(0, 5), '2026-01-01', '2026-01-31'), null);
});

test('a year band starts on the Monday of its first day and keeps the days to come blank', () => {
	const readings = days('2025-11-08', 329, () => 6000);
	const band = yearBand(readings, '2025-11-08', '2026-11-07')!;
	assert.equal(band.start, '2025-11-03');
	assert.equal(band.first, '2025-11-08');
	assert.equal(band.end, '2026-11-08');
	assert.equal(band.weeks, 53);
	assert.equal(band.cells.length, 365);
	assert.deepEqual([band.cells[0]!.col, band.cells[0]!.row], [0, 5]);
	assert.equal(band.cells.at(-1)!.day, '2026-11-07');
	assert.equal(band.cells.at(-1)!.wh, null, 'days after the latest reading stay blank');
	assert.equal(band.weekdays[0], 6);
	assert.deepEqual(rangeOutline(band, '2025-11-01', '2025-11-09')?.slice(0, 2), [
		[0, 5],
		[1, 5]
	]);
	assert.equal(yearBand(readings, '2026-02-01', '2026-01-01'), null);
});

test('the contract year holds the day: the latest anniversary on or before it', () => {
	assert.equal(contractYearStart('2024-03-15', '2026-10-02'), '2026-03-15');
	assert.equal(contractYearStart('2024-03-15', '2026-03-14'), '2025-03-15');
	assert.equal(contractYearStart('2024-03-15', '2026-03-15'), '2026-03-15');
	assert.equal(contractYearStart('2024-03-15', '2024-01-01'), '2024-03-15');
});

test('the picker offers the contract years first, then calendar years, twelve months and three years', () => {
	const years = calendarYears('2024-06-01', '2026-10-02', '2025-11-08');
	assert.deepEqual(
		years.map((y) => y.id),
		['contract:0', 'contract:1', 'contract:2', 'year:2026', 'year:2025', 'year:2024', 'last', 'all']
	);
	assert.deepEqual([years[0]!.from, years[0]!.to, years[0]!.label], ['2025-11-08', '2026-11-07', 'Année de régul 25–26']);
	assert.deepEqual([years[2]!.from, years[2]!.to], ['2023-11-08', '2024-11-07']);
	const plain = calendarYears('2026-01-10', '2026-10-02', null);
	assert.deepEqual(
		plain.map((y) => y.id),
		['last', 'year:2026', 'all']
	);
	assert.equal(plain[0]!.from, '2025-10-03');
	assert.deepEqual(calendarYears('', '', null), []);
});

test('scaleBottom and stepOf: the usual days spread over every step', () => {
	const kwh = Array.from({ length: 100 }, (_, i) => 8 + i * 0.14);
	assert.equal(scaleBottom(kwh), 8);
	assert.equal(scaleBottom([]), 0);
	assert.equal(scaleBottom(kwh, 22), 8);
	assert.equal(scaleBottom(kwh, 10), 5, 'never above half the top');
	assert.equal(stepOf(8, 22, 8), 0);
	assert.equal(stepOf(15, 22, 8), 2);
	assert.equal(stepOf(21.9, 22, 8), 4);
	assert.equal(stepOf(3, 22, 8), 0);
});
