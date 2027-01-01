import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthForecast, normalTemperature, spendInsight } from '../src/lib/spendForecast';
import { addDays, type Reading } from '../src/lib/linky';
import type { HeatingSignature } from '../src/lib/gasUses';

const SIG: HeatingSignature = { base: 5, water: 4, cooking: 1, slope: 2, threshold: 16, r2: 0.95, days: 300, outliers: 0, persons: 2, gasWater: false };

function history(): Record<string, number> {
	const temps: Record<string, number> = {};
	for (let d = '2027-01-01'; d < '2030-12-01'; d = addDays(d, 1)) temps[d] = 8;
	return temps;
}

test('the seasonal normal is the same calendar days of earlier years', () => {
	const temps = history();
	assert.equal(normalTemperature(temps, '2030-11-20'), 8);
	assert.equal(normalTemperature({ '2029-11-20': 3 }, '2030-11-20'), null);
});

test('the month adds read days, forecast days and normal days through the signature, with a range', () => {
	const temps = history();
	const readings: Reading[] = [];
	for (let d = '2030-10-20'; d < '2030-11-10'; d = addDays(d, 1)) readings.push([d, 20_000]);
	const forecast: Record<string, { t: number }> = {};
	for (let k = 0; k < 7; k++) forecast[addDays('2030-11-10', k)] = { t: 6 };
	const f = monthForecast(readings, temps, forecast, SIG, '2030-11-10')!;
	assert.deepEqual([f.readDays, f.forecastDays, f.normalDays], [9, 7, 14]);
	const expected = 9 * 20 + 7 * (5 + 2 * 10) + 14 * (5 + 2 * 8);
	assert.ok(Math.abs(f.kwh - expected) < 1e-9);
	assert.ok(Math.abs(f.high - f.kwh - 14 * 2 * 2) < 1e-9);
	assert.ok(Math.abs(f.kwh - f.low - 14 * 2 * 2) < 1e-9);
	const flat = monthForecast(readings, temps, forecast, null, '2030-11-10')!;
	assert.ok(Math.abs(flat.kwh - 30 * 20) < 1e-9);
	assert.equal(monthForecast(readings.slice(0, 3), temps, forecast, SIG, '2030-11-10'), null);
	const [it] = spendInsight(null, f, { gas: 0.1, gasMonthly: 20, elec: 0.2, elecMonthly: 15 }, { month: () => 'Novembre', money: (n) => `${Math.round(n)} €` });
	assert.match(it!.text, /^Novembre : ≈ \d+ € \(\d+ €–\d+ €\)$/);
});

test('a past day not read yet is modelled at its measured temperature', () => {
	const temps = history();
	temps['2030-11-09'] = -4;
	const readings: Reading[] = [];
	for (let d = '2030-10-20'; d < '2030-11-09'; d = addDays(d, 1)) readings.push([d, 20_000]);
	const f = monthForecast(readings, temps, {}, SIG, '2030-11-10')!;
	assert.deepEqual([f.readDays, f.forecastDays], [8, 1]);
	const g = monthForecast([...readings, ['2030-11-09', 20_000]], temps, {}, SIG, '2030-11-10')!;
	assert.ok(Math.abs(f.kwh - g.kwh - (5 + 2 * 20 - 20)) < 1e-9);
});
