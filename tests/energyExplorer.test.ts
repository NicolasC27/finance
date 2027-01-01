import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampRange, dayRows, energyFigures, expectedBand, explorerEvents, signatureTolerance, heatStep, hourly, moveRange, rangeCost, rangeCsv, rangeLabel, rangePresets, weatherFigures, weekGrid, weightedPrice, zoomRange } from '../src/lib/energyExplorer';
import { weatherByMonth, weatherByRange } from '../src/lib/weatherNormal';
import { addDays, type Reading } from '../src/lib/linky';
import type { HeatingSignature } from '../src/lib/gasUses';

const days = (from: string, n: number, wh: (i: number) => number): Reading[] => Array.from({ length: n }, (_, i) => [addDays(from, i), wh(i)]);
const bounds = { from: '2024-01-01', to: '2026-10-02' };

test('day rows line both energies, the temperature and the year before on every day', () => {
	const elec = days('2025-01-01', 397, () => 10_000);
	const gas = days('2026-01-30', 3, (i) => 20_000 + i * 1000);
	const rows = dayRows(elec, gas, { '2026-01-31': 3.5 }, { from: '2026-01-30', to: '2026-02-03' });
	assert.equal(rows.length, 5);
	assert.deepEqual(rows[1], { day: '2026-01-31', elec: 10, gas: 21, t: 3.5, elecBefore: 10, gasBefore: null });
	assert.equal(rows[4]!.elec, null);
	assert.deepEqual(dayRows(elec, gas, {}, { from: '2026-02-01', to: '2026-01-01' }), []);
});

test('the brush keeps its length, stays inside the bounds and zooms around its middle', () => {
	assert.deepEqual(moveRange({ from: '2026-09-01', to: '2026-09-30' }, 7, bounds), { from: '2026-09-03', to: '2026-10-02' });
	assert.deepEqual(moveRange({ from: '2024-01-05', to: '2024-01-10' }, -30, bounds), { from: '2024-01-01', to: '2024-01-06' });
	assert.deepEqual(zoomRange({ from: '2026-01-01', to: '2026-01-30' }, 0.5, bounds), { from: '2026-01-08', to: '2026-01-22' });
	assert.deepEqual(zoomRange({ from: '2026-01-01', to: '2026-01-08' }, 0.5, bounds), { from: '2026-01-01', to: '2026-01-07' });
	const wide = zoomRange({ from: '2026-09-01', to: '2026-09-30' }, 2, bounds);
	assert.equal(wide.to, '2026-10-02');
	assert.equal(wide.from, addDays('2026-10-02', -59));
	assert.deepEqual(clampRange({ from: '2023-01-01', to: '2030-01-01' }, bounds), bounds);
});

test('presets: contract year, 30 days, latest winter, this month, everything, clamped to the readings', () => {
	const presets = rangePresets(bounds, '2026-10-27', { from: '2025-11-08', to: '2026-11-07' });
	assert.deepEqual(
		presets.map((p) => [p.id, p.range.from, p.range.to]),
		[
			['contract', '2025-11-08', '2026-10-02'],
			['30d', '2026-09-03', '2026-10-02'],
			['winter', '2025-11-01', '2026-03-31'],
			['month', '2026-10-01', '2026-10-02'],
			['all', '2024-01-01', '2026-10-02']
		]
	);
	const december = rangePresets({ from: '2024-01-01', to: '2025-12-15' }, '2025-12-16', null);
	assert.deepEqual(december.find((p) => p.id === 'winter')?.range, { from: '2025-11-01', to: '2025-12-15' });
	assert.equal(december.some((p) => p.id === 'contract'), false);
});

test('range figures: kWh, cost with the subscription, change against the same days a year before', () => {
	const elec = days('2025-01-01', 400, (i) => (i < 365 ? 10_000 : 11_000));
	const f = energyFigures(elec, { from: '2026-01-01', to: '2026-01-10' }, { prices: { periods: [], current: { kwh: 0.2, monthly: 36.5 } } })!;
	assert.equal(f.days, 10);
	assert.equal(f.last, '2026-01-10');
	assert.equal(f.kwh, 110);
	assert.equal(f.perDay, 11);
	assert.equal(Math.round(f.cost!.euros * 100) / 100, 22 + 12);
	assert.equal(Math.round(f.change! * 100), 10);
	assert.equal(f.paired, 10);
	assert.equal(f.normal, null);
	assert.deepEqual(f.peak, { day: '2026-01-01', kwh: 11 });
	assert.equal(energyFigures(elec, { from: '2025-01-01', to: '2025-01-10' })!.change, null, 'nothing a year before');
	assert.equal(energyFigures(elec, { from: '2027-01-01', to: '2027-01-10' }), null);
});

test('equal-weather change only with a signature explaining 80 % of the spread', () => {
	const temps: Record<string, number> = {};
	for (let i = 0; i < 800; i++) temps[addDays('2024-10-01', i)] = i < 400 ? 5 : 2;
	const gas = days('2024-10-01', 800, (i) => (i < 400 ? 20_000 + 10_000 : 20_000 + 16_000));
	const sig: HeatingSignature = { base: 0, water: 0, cooking: 0, slope: 2, threshold: 15, r2: 0.9, days: 800, outliers: 0, persons: 2, gasWater: false };
	const range = { from: '2025-11-05', to: '2025-11-30' };
	const f = energyFigures(gas, range, { sig, temps })!;
	assert.equal(Math.round(f.change! * 100), 20);
	assert.equal(Math.round(f.normal! * 100), 0, '6 kWh more for 3 °C colder at 2 kWh per degree');
	assert.equal(f.paired, 26);
	assert.equal(energyFigures(gas, range, { sig: { ...sig, r2: 0.6 }, temps })!.normal, null);
	const holes = { ...temps };
	for (let i = 0; i < 10; i++) delete holes[addDays('2024-11-05', i)];
	const g = energyFigures(gas, range, { sig, temps: holes })!;
	assert.equal(g.normal, null, '16 of 26 days paired with temperatures is under 80 %');
	assert.equal(Math.round(g.change! * 100), 20, 'the raw change keeps every read pair');
	const partial = { ...temps };
	for (let i = 0; i < 3; i++) delete partial[addDays('2024-11-05', i)];
	const p = energyFigures(gas, range, { sig, temps: partial })!;
	assert.equal(p.paired, 23, 'raw and equal-weather changes over the same 23 days');
	assert.equal(Math.round(p.change! * 100), 20);
	const month = weatherByMonth(gas, temps, sig).get('2025-11')!;
	const sameMonth = weatherByRange(gas, temps, sig, '2025-11-01', '2025-11-30')!;
	assert.deepEqual(sameMonth, month);
	assert.equal(weatherByRange(gas, temps, sig, '2025-11-01', '2025-11-03'), null);
});

test('weather figures of a range', () => {
	const temps: Record<string, number> = {};
	[4, 0, -2, 1, 3, -1, -3, 5].forEach((t, i) => (temps[addDays('2026-01-01', i)] = t));
	const gas = days('2026-01-01', 7, () => 40_000);
	const sig: HeatingSignature = { base: 5, water: 0, cooking: 5, slope: 2, threshold: 15, r2: 0.9, days: 300, outliers: 0, persons: 2, gasWater: false };
	const w = weatherFigures(temps, { from: '2026-01-01', to: '2026-01-08' }, gas, sig)!;
	assert.equal(w.days, 8);
	assert.equal(w.mean, 7 / 8);
	assert.equal(w.dju, 18 * 8 - 7);
	assert.deepEqual(w.heating, { kwh: 7 * 35, dju: 18 * 7 - 2, days: 7, perDju: 245 / 124 }, 'heating only, over the degree days of the gas days');
	assert.equal(weatherFigures(temps, { from: '2026-01-01', to: '2026-01-08' }, gas)!.heating, null, 'no signature');
	assert.equal(weatherFigures(temps, { from: '2026-01-01', to: '2026-01-08' }, gas, { ...sig, r2: 0.7 })!.heating, null, 'loose signature');
	assert.equal(weatherFigures(temps, { from: '2026-01-01', to: '2026-01-01' }, gas, sig)!.heating, null, 'under MIN_DJU');
	assert.equal(weatherFigures({}, { from: '2026-01-01', to: '2026-01-08' }), null);
	const warm = { ...temps, '2026-01-08': 20 };
	const w8 = weatherFigures(warm, { from: '2026-01-01', to: '2026-01-08' }, days('2026-01-01', 8, (i) => (i === 7 ? 3_000 : 40_000)), sig)!;
	assert.equal(w8.heating!.kwh, 7 * 35, 'a day above the threshold adds no heating, nor a negative one');
});

test('events of every source, by first day', () => {
	const fmt = { money: (n: number) => `${n} €`, kwh: (n: number) => `${n} kWh`, day: (d: string) => d.slice(5) };
	const events = explorerEvents(
		{
			debits: [
				{ date: '2026-02-10', amount: 61.5, energy: 'elec', oneOff: false },
				{ date: '2026-01-10', amount: 117.3, energy: 'gas', oneOff: true }
			],
			invoices: [{ date: '2026-01-05', from: '2025-12-01', to: '2025-12-31', total: 80, kwh: 300, energy: 'elec' }],
			holidays: [{ label: 'Ski', start: '2026-02-14', end: '2026-02-21' }],
			cycles: [{ start: '2026-02-12T19:00', name: 'Lave-linge', program: 'Coton', kwh: 0.9 }],
			abnormal: [{ day: '2026-01-20', energy: 'gas', kwh: 80, expected: 50, excess: 30 }]
		},
		fmt
	);
	assert.deepEqual(
		events.map((e) => [e.kind, e.from]),
		[
			['invoice', '2026-01-05'],
			['settlement', '2026-01-10'],
			['abnormal', '2026-01-20'],
			['debit', '2026-02-10'],
			['cycle', '2026-02-12'],
			['holiday', '2026-02-14']
		]
	);
	assert.equal(events[1]!.label, 'Régul. gaz');
	assert.equal(events[5]!.to, '2026-02-21');
	assert.equal(events[5]!.value, '8 j');
	assert.equal(events[4]!.value, 'Coton · 0.9 kWh');
});

test('weekday × half-hour grid of the complete curve days, with the standby, the mean and the true peak', () => {
	const flat = (w: number) => Array.from({ length: 48 }, (_, i) => (i === 40 ? w * 3 : w));
	const curve: Record<string, number[]> = { '2026-01-05': flat(200), '2026-01-12': flat(400), '2026-01-06': flat(100), '2026-01-07': [1, 2], '2026-02-01': flat(900) };
	const g = weekGrid(curve, { from: '2026-01-01', to: '2026-01-31' })!;
	assert.equal(g.days, 3);
	assert.equal(g.cells[0]![0], 300);
	assert.equal(g.cells[0]![40], 900);
	assert.equal(g.cells[1]![0], 100);
	assert.equal(g.cells[2]![0], null);
	assert.equal(g.max, 900);
	assert.equal(g.standby, null, 'under a week of nights');
	assert.equal(Math.round(g.profile[0]!), Math.round(700 / 3));
	assert.deepEqual(g.profileMax, { slot: 40, watts: 700 });
	assert.deepEqual(g.peak, { day: '2026-01-12', slot: 40, watts: 1200 });
	assert.equal(weekGrid(curve, { from: '2025-01-01', to: '2025-01-31' }), null);
	const night = (low: number) => Array.from({ length: 48 }, (_, i) => (i === 3 ? low : 600));
	const week: Record<string, number[]> = {};
	[100, 120, 140, 160, 180, 200, 220, 900].forEach((w, i) => (week[addDays('2026-03-01', i)] = night(w)));
	assert.equal(weekGrid(week, { from: '2026-03-01', to: '2026-03-07' })!.standby, 160, 'mean of the night lows, as the page');
});

test('cost: each day at the invoice covering it, else today, the subscription from the first to the last read day', () => {
	const elec = days('2026-01-01', 9, () => 10_000);
	const periods = [{ from: '2025-12-01', to: '2026-01-04', kwh: 0.1, monthly: 36.5 }];
	const c = rangeCost(elec, { from: '2026-01-01', to: '2026-01-10' }, { periods, current: { kwh: 0.2, monthly: 73 } })!;
	assert.equal(c.billedDays, 4);
	assert.equal(c.currentDays, 5);
	assert.equal(c.subscription, true);
	assert.equal(Math.round(c.euros * 100) / 100, 4 + 10 + 4 * 1.2 + 5 * 2.4, 'the 10th, after the last read day, left out');
	assert.equal(c.subscriptionDays, 9);
	const gap = rangeCost(elec.filter(([d]) => d !== '2026-01-05'), { from: '2026-01-01', to: '2026-01-10' }, { periods, current: { kwh: 0.2, monthly: 73 } })!;
	assert.equal(gap.subscriptionDays, 9, 'an unread day between two read ones still pays its subscription');
	const bare = rangeCost(elec, { from: '2026-01-05', to: '2026-01-10' }, { periods, current: { kwh: 0.2, monthly: 0 } })!;
	assert.equal(bare.subscription, false);
	assert.equal(Math.round(bare.euros * 100) / 100, 10);
	assert.equal(rangeCost(elec, { from: '2026-01-01', to: '2026-01-10' }, { periods, current: null }), null, 'read days without a price');
	assert.equal(rangeCost(elec, { from: '2026-01-01', to: '2026-01-04' }, { periods, current: null })!.billedDays, 4);
	assert.equal(weightedPrice([{ kwh: 10, offPeak: 4 }, { kwh: 10, offPeak: 6 }], 0.25, 0.15), 0.2);
	assert.equal(Math.round(weightedPrice([{ kwh: 10, offPeak: 8 }], 0.25, 0.15)! * 1000) / 1000, 0.17);
	assert.equal(weightedPrice([], 0.25, 0.15), null);
});

test('CSV of the range with semicolons and decimal commas', () => {
	const csv = rangeCsv([
		{ day: '2026-01-01', elec: 10.25, gas: null, t: -1.25, elecBefore: null, gasBefore: null },
		{ day: '2026-01-02', elec: null, gas: 30, t: null, elecBefore: null, gasBefore: null }
	]);
	assert.equal(csv, 'date;électricité (kWh);gaz (kWh);température (°C)\n2026-01-01;10,250;;-1,3\n2026-01-02;;30,000;\n');
});

test('hourly heat cells, shaded from the standby to the peak', () => {
	assert.deepEqual(hourly([100, 300, null, 50, 10, 20]), [200, null, 15]);
	assert.equal(heatStep(150, 150, 3000), 0);
	assert.equal(heatStep(3000, 150, 3000), 4);
	assert.equal(heatStep(1575, 150, 3000), 2);
	assert.equal(heatStep(100, 150, 3000), 0, 'under the standby stays the lightest');
});

test('range title without repeating its month and year', () => {
	assert.equal(rangeLabel('2026-10-01', '2026-10-27'), '1 → 27 oct. 2026');
	assert.equal(rangeLabel('2026-09-03', '2026-10-27'), '3 sept. → 27 oct. 2026');
	assert.equal(rangeLabel('2025-11-01', '2026-10-27'), '1 nov. 2025 → 27 oct. 2026');
	assert.equal(rangeLabel('2026-10-27', '2026-10-27'), '27 oct. 2026');
});

test('expected gas band: the signature for the day’s temperature, ± the tolerance, days above flagged', () => {
	const sig: HeatingSignature = { base: 6, water: 4, cooking: 2, slope: 3, threshold: 16, r2: 0.9, days: 200, outliers: 0, persons: 2, gasWater: false };
	const gas = days('2026-01-01', 3, (i) => [36_000, 45_000, 20_000][i]!);
	const temps = { '2026-01-01': 6, '2026-01-02': 6 };
	const band = expectedBand(dayRows([], gas, temps, { from: '2026-01-01', to: '2026-01-03' }), temps, sig, 0.15);
	assert.equal(band[0]!.expected, 36);
	assert.equal(Math.round(band[0]!.hi * 100) / 100, 41.4);
	assert.equal(band[0]!.above, false);
	assert.equal(band[1]!.above, true);
	assert.equal(band[2], null, 'no temperature');
	const low = expectedBand(dayRows([], days('2026-01-01', 1, () => 6000), { '2026-01-01': 20 }, { from: '2026-01-01', to: '2026-01-01' }), { '2026-01-01': 20 }, sig, 0.15);
	assert.deepEqual([low[0]!.lo, low[0]!.hi], [5, 7], 'a kWh at least on each side');
});

test('signature tolerance: two robust deviations of the relative gap, bounded; null under 30 days', () => {
	const sig: HeatingSignature = { base: 6, water: 4, cooking: 2, slope: 3, threshold: 16, r2: 0.9, days: 200, outliers: 0, persons: 2, gasWater: false };
	const temps: Record<string, number> = {};
	for (let i = 0; i < 60; i++) temps[addDays('2026-01-01', i)] = 6;
	const gas = days('2026-01-01', 60, (i) => 36_000 * (i % 2 ? 1.1 : 0.9));
	assert.equal(Math.round(signatureTolerance(gas, temps, sig)! * 1000) / 1000, Math.round(2 * 1.4826 * 0.1 * 1000) / 1000);
	assert.equal(signatureTolerance(days('2026-01-01', 60, () => 36_000), temps, sig), 0.08, 'kept above the lower bound');
	assert.equal(signatureTolerance(gas.slice(0, 20), temps, sig), null);
});
