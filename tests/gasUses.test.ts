import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cookingPerDay, degreeDays, gasMonthUses, heatingSignature, oneDegreeSaving, splitGasDay, waterFactors } from '../src/lib/gasUses';
import { addDays, type Reading } from '../src/lib/linky';
import { parseDailyMeans } from '../src/lib/weather';
import { cleanDayRange } from '../server/weather';

/** Hot water not on gas: a flat level, as before the seasonal model. */
const FLAT = { hotWater: 'other' as const };

/** A year of days: temperature as a cosine (2 °C in January, 22 °C in July), gas 6 kWh + 3 kWh per degree under 16 °C. */
function year(start = '2025-10-01', days = 365): { gas: Reading[]; temps: Record<string, number> } {
	const gas: Reading[] = [];
	const temps: Record<string, number> = {};
	for (let k = 0; k < days; k++) {
		const day = addDays(start, k);
		const doy = (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${day.slice(0, 4)}-01-01T00:00:00Z`)) / 86_400_000;
		const t = Math.round((12 - 10 * Math.cos(((doy - 15) / 365) * 2 * Math.PI)) * 10) / 10;
		temps[day] = t;
		gas.push([day, Math.round((6 + 3 * Math.max(0, 16 - t)) * 1000)]);
	}
	return { gas, temps };
}

test('the heating signature finds the base, the slope and the threshold', () => {
	const { gas, temps } = year();
	const s = heatingSignature(gas, temps, FLAT)!;
	assert.ok(Math.abs(s.base - 6) < 0.1);
	assert.ok(Math.abs(s.slope - 3) < 0.1);
	assert.equal(s.threshold, 16);
	assert.ok(s.r2 > 0.99);
	assert.equal(heatingSignature(gas.slice(0, 20), temps, FLAT), null);
});

test('a gas day splits into heating and hot water + cooking; months add up', () => {
	const { gas, temps } = year();
	const s = heatingSignature(gas, temps, FLAT)!;
	assert.deepEqual(splitGasDay(5, 18, s), { heating: 0, water: 5, cooking: 0 });
	const cold = splitGasDay(36, 6, s);
	assert.ok(Math.abs(cold.water - s.base) < 1e-9 && Math.abs(cold.heating + cold.water - 36) < 1e-9);
	const months = gasMonthUses(gas, temps, s);
	const jan = months.get('2026-01')!;
	const janKwh = gas.filter(([d]) => d.startsWith('2026-01')).reduce((t, [, wh]) => t + wh / 1000, 0);
	assert.ok(Math.abs(jan.heating + jan.water - janKwh) < 1e-6);
	assert.ok(jan.heating > jan.water * 3);
	assert.equal(months.get('2026-07')!.heating, 0);
	const julyGap = Object.fromEntries(Object.entries(temps).filter(([d]) => !d.startsWith('2026-07')));
	assert.equal(gasMonthUses(gas, julyGap, s).has('2026-07'), false);
});

test('one degree less saves the slope for each heated day; degree days use base 18', () => {
	const { gas, temps } = year();
	const s = heatingSignature(gas, temps, FLAT)!;
	const saved = oneDegreeSaving(s, temps, '2026-10-01')!;
	const heated = Object.values(temps).filter((t) => t < s.threshold).length;
	assert.ok(Math.abs(saved - s.slope * heated) < s.slope * 10);
	assert.equal(oneDegreeSaving(s, temps, '2026-01-01'), null);
	assert.equal(degreeDays([20, 18, 10, 3.5]), 22.5);
});

test('daily means are read from an Open-Meteo answer; the server takes forward ranges only', () => {
	assert.deepEqual(parseDailyMeans({ daily: { time: ['2026-01-01', '2026-01-02', 'x'], temperature_2m_mean: [3.14, null, 2] } }), { '2026-01-01': 3.1 });
	assert.deepEqual(parseDailyMeans(null), {});
	assert.deepEqual(cleanDayRange('2026-01-01', '2026-01-31'), { start: '2026-01-01', end: '2026-01-31' });
	assert.equal(cleanDayRange('2026-02-01', '2026-01-31'), null);
	assert.equal(cleanDayRange('2020-01-01', '2026-01-31'), null);
});

test('hot water follows the cold-water season, cooking comes from the household, absences leave the fit', () => {
	const { temps } = year('2025-01-01', 730);
	const days = Object.keys(temps).sort();
	const f = waterFactors(days, temps);
	assert.ok(f.get('2026-02-01')! > 1.05 && f.get('2026-08-01')! < 0.95);
	const home = { hotWater: 'gas' as const, cooking: 'mixed' as const, persons: 3 };
	const cook = cookingPerDay(home);
	assert.ok(Math.abs(cook * 365 - (70 + 55 * 3)) < 1e-9);
	assert.equal(cookingPerDay({ cooking: 'electric' }), 0);
	assert.ok(Math.abs(cookingPerDay({ cooking: 'gas', persons: 3 }) - cook * 1.5) < 1e-9);
	const away = new Set(days.filter((d) => d >= '2026-08-05' && d < '2026-08-20'));
	const gas: Reading[] = days.map((d) => [d, Math.round((away.has(d) ? 0.4 : cook + 8 * f.get(d)! + 3 * Math.max(0, 16 - temps[d]!)) * 1000)]);
	const s = heatingSignature(gas, temps, home)!;
	assert.ok(Math.abs(s.water - 8) < 0.15, `water ${s.water}`);
	assert.ok(Math.abs(s.slope - 3) < 0.1, `slope ${s.slope}`);
	assert.equal(s.threshold, 16);
	assert.ok(s.outliers >= away.size - 2, `outliers ${s.outliers}`);
	assert.equal(s.cooking, cook);
	const jan = gasMonthUses(gas, temps, s).get('2026-01')!;
	const janKwh = gas.filter(([d]) => d.startsWith('2026-01')).reduce((t, [, wh]) => t + wh / 1000, 0);
	assert.ok(Math.abs(jan.heating + jan.water + jan.cooking - janKwh) < 1e-6);
	assert.ok(Math.abs(jan.cooking - cook * 31) < 0.5);
	assert.ok(jan.water / 31 > 8.4, `january water a day ${jan.water / 31}`);
	const jul = gasMonthUses(gas, temps, s).get('2026-07')!;
	assert.ok(jul.water / 31 < 7.6 && jul.heating === 0);
});
