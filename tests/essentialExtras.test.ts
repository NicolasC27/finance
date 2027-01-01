import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays } from '../src/lib/linky.ts';
import { cycleDays, dayReasons, expectedGasDays, gasWeatherReason, lastYearWeek, monthConsumed, monthEndFromMean, recentIndoor } from '../src/lib/essentialExtras.ts';
import type { HeatingSignature } from '../src/lib/gasUses.ts';

const DAY = '2026-10-20';
const week = (v: number, extra: Record<string, number> = {}) => ({ ...Object.fromEntries(Array.from({ length: 7 }, (_, i) => [addDays(DAY, i - 7), v])), ...extra });

test('dayReasons: a colder day explains gas, nothing under 2 °C', () => {
	const none = { cycles: new Map(), plugs: [] };
	assert.deepEqual(dayReasons(DAY, 'gas', { ...none, temps: week(12, { [DAY]: 8.6 }) }), ['3 °C plus froid que d’habitude']);
	assert.deepEqual(dayReasons(DAY, 'gas', { ...none, temps: week(12, { [DAY]: 10.5 }) }), []);
	assert.deepEqual(dayReasons(DAY, 'gas', { ...none, temps: { [DAY]: 2 } }), []);
});

test('dayReasons: Miele cycles and plugs over their usual explain electricity, biggest first', () => {
	const cycles = [
		{ device: 'a', name: 'Lave-linge', program: 'Coton', start: `${DAY}T09:00:00`, end: `${DAY}T10:30:00`, kwh: 0.62, liters: 48 },
		{ device: 'b', name: 'Sèche-linge', program: 'Coton', start: `${DAY}T11:00:00`, end: `${DAY}T13:00:00`, kwh: 1.18, liters: null },
		{ device: 'a', name: 'Lave-linge', program: 'Express', start: `${addDays(DAY, -1)}T09:00:00`, end: `${addDays(DAY, -1)}T09:30:00`, kwh: 0.4, liters: 30 }
	];
	const plugs = [
		{ name: 'Déshumidificateur', days: week(1000, { [DAY]: 1900 }) },
		{ name: 'Bureau', days: week(400, { [DAY]: 500 }) }
	];
	assert.deepEqual(dayReasons(DAY, 'elec', { temps: {}, cycles: cycleDays(cycles), plugs }), ['Sèche-linge 1,2 kWh', 'Déshumidificateur +0,9 kWh']);
	const daily = Array.from({ length: 8 }, (_, i) => ({ device: 'b', name: 'Sèche-linge', program: 'Coton', start: `${addDays(DAY, i - 7)}T11:00:00`, end: `${addDays(DAY, i - 7)}T13:00:00`, kwh: 1.2, liters: null }));
	assert.deepEqual(dayReasons(DAY, 'elec', { temps: {}, cycles: cycleDays(daily), plugs: [] }), []);
	assert.deepEqual(dayReasons(DAY, 'elec', { temps: {}, cycles: new Map(), plugs: [] }), []);
});

test('dayReasons: an appliance metered by Miele and by a plug of the same name is named once', () => {
	const cycles = [{ device: 'b', name: 'Sèche-linge', program: 'Coton', start: `${DAY}T11:00:00`, end: `${DAY}T13:00:00`, kwh: 1.18, liters: null }];
	const plugs = [
		{ name: 'Sèche-linge', days: week(100, { [DAY]: 1300 }) },
		{ name: 'Bureau', days: week(400, { [DAY]: 900 }) }
	];
	assert.deepEqual(dayReasons(DAY, 'elec', { temps: {}, cycles: cycleDays(cycles), plugs }), ['Sèche-linge +1,2 kWh', 'Bureau +0,5 kWh']);
});

test('lastYearWeek: electricity on the same weekdays a year before at today’s prices, null with a hole', () => {
	const days = (end: string, wh: number) => Array.from({ length: 7 }, (_, i) => [addDays(end, i - 6), wh] as [string, number]);
	const elec = [...days(addDays(DAY, -364), 10_000), ...days(DAY, 8_000)];
	const r = lastYearWeek(elec, { gas: null, elec: 0.2 }, DAY)!;
	assert.equal(Math.round(r.now * 100) / 100, 11.2);
	assert.equal(Math.round(r.change * 100), -20);
	assert.equal(lastYearWeek(elec.slice(1), { gas: null, elec: 0.2 }, DAY), null);
});

test('lastYearWeek: gas only at equal weather, left out without a reliable signature', () => {
	const days = (end: string, wh: number) => Array.from({ length: 7 }, (_, i) => [addDays(end, i - 6), wh] as [string, number]);
	const elec = [...days(addDays(DAY, -364), 10_000), ...days(DAY, 10_000)];
	assert.deepEqual(lastYearWeek(elec, { gas: 0.1, elec: 0.2 }, DAY)!.energies, ['elec']);
	const r = lastYearWeek(elec, { gas: 0.1, elec: 0.2 }, DAY, { kwh: 150, adjusted: 100, days: 7 })!;
	assert.deepEqual(r.energies, ['gas', 'elec']);
	assert.equal(Math.round(r.now * 100) / 100, 29);
	assert.equal(Math.round(r.then * 100) / 100, 24);
	assert.equal(lastYearWeek([], { gas: 0.1, elec: 0.2 }, DAY, { kwh: 150, adjusted: 100, days: 5 }), null);
});

const SIG: HeatingSignature = { base: 8, water: 6, cooking: 2, slope: 3, threshold: 16, r2: 0.9, days: 200, outliers: 0, persons: 2, gasWater: false };

test('expectedGasDays: the signature at each day\'s temperature, days without one left out', () => {
	const temps = { [DAY]: 9, [addDays(DAY, 1)]: 18 };
	const map = expectedGasDays([DAY, addDays(DAY, 1), addDays(DAY, 2)], temps, SIG);
	assert.deepEqual([...map.keys()], [DAY, addDays(DAY, 1)]);
	assert.equal(map.get(DAY)!.kwh, 2 + 6 + 3 * 7);
	assert.equal(map.get(DAY)!.t, 9);
	assert.equal(map.get(addDays(DAY, 1))!.kwh, 8);
});

test('recentIndoor: mean of the last days with sensors, null under three', () => {
	const by: Record<string, number> = { [addDays(DAY, -1)]: 20.4, [addDays(DAY, -2)]: 20.8, [addDays(DAY, -4)]: 20.6, [DAY]: 25 };
	assert.deepEqual(recentIndoor((d) => by[d] ?? null, DAY), { mean: 20.6, days: 3 });
	assert.equal(recentIndoor((d) => (d === addDays(DAY, -1) ? 20 : null), DAY), null);
});

test('gasWeatherReason: a gas day at +50 % over the weather-expected cost is its own cause', () => {
	assert.equal(gasWeatherReason(3.24, { euros: 2, t: 9.4 }), '+62 % vs attendu à 9 °C');
	assert.equal(gasWeatherReason(2.9, { euros: 2, t: 9 }), null);
	assert.equal(gasWeatherReason(2, { euros: 0, t: 9 }), null);
});

test('monthEndFromMean: the read days carried to the month end, not before the 10th', () => {
	assert.equal(monthEndFromMean('2026-10-20', 40, 20), 62);
	assert.equal(monthEndFromMean('2026-10-09', 18, 9), null);
	assert.equal(monthEndFromMean('2026-10-20', 14, 7), null);
});

test('monthConsumed: plain sum of the read days from the 1st, per energy', () => {
	const rows = [
		{ day: '2026-09-30', gas: 9, elec: 9 },
		{ day: '2026-10-01', gas: 2, elec: 1 },
		{ day: '2026-10-02', gas: 3, elec: null },
		{ day: '2026-10-03', gas: 1, elec: 2 },
		{ day: '2026-10-04', gas: 5, elec: 5 }
	];
	assert.deepEqual(monthConsumed(rows, { gas: true, elec: true }, '2026-10-03'), { month: '2026-10', to: '2026-10-03', gas: 6, elec: 3, total: 9, missing: 1 });
	assert.deepEqual(monthConsumed(rows, { gas: false, elec: true }, '2026-10-03'), { month: '2026-10', to: '2026-10-03', gas: null, elec: 3, total: 3, missing: 1 });
	assert.deepEqual(monthConsumed(rows, { gas: true, elec: false }, '2026-10-04'), { month: '2026-10', to: '2026-10-04', gas: 11, elec: null, total: 11, missing: 0 });
});

test('monthConsumed: a day absent from the rows counts as missing, nothing read gives null', () => {
	const rows = [{ day: '2026-10-03', gas: 4, elec: 1 }];
	assert.equal(monthConsumed(rows, { gas: true, elec: true }, '2026-10-03')?.missing, 2);
	assert.equal(monthConsumed(rows, { gas: true, elec: true }, '2026-10-03')?.total, 5);
	assert.equal(monthConsumed([{ day: '2026-11-01', gas: null, elec: null }], { gas: true, elec: true }, '2026-11-01'), null);
	assert.equal(monthConsumed([{ day: '2026-11-01', gas: null, elec: 2 }], { gas: true, elec: true }, '2026-11-01')?.gas, null, 'a meter silent all month is unknown, not 0');
});
