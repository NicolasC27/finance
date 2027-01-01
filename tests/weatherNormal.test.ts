import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heatingSignature } from '../src/lib/gasUses';
import { addDays, type Reading } from '../src/lib/linky';
import { changeLabel, changes, combineComparisons, electricSignature, expectedDay, weatherByMonth, weatherInsight, yearBeforeDay, yearKwh } from '../src/lib/weatherNormal';

const FLAT = { hotWater: 'other' as const };
const money = (n: number) => `${Math.round(n)} €`;

/** Two years of days: a cosine temperature (`shift` °C in the second year) and gas 6 kWh + 3 kWh per degree under 16 °C (× `use` the second year). */
function twoYears(shift: number, use = 1): { gas: Reading[]; temps: Record<string, number> } {
	const gas: Reading[] = [];
	const temps: Record<string, number> = {};
	for (let k = 0; k < 730; k++) {
		const day = addDays('2024-10-01', k);
		const doy = (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${day.slice(0, 4)}-01-01T00:00:00Z`)) / 86_400_000;
		const second = day >= '2025-10-01';
		const t = Math.round((12 - 10 * Math.cos(((doy - 15) / 365) * 2 * Math.PI) + (second ? shift : 0)) * 10) / 10;
		temps[day] = t;
		gas.push([day, Math.round((6 + 3 * Math.max(0, 16 - t)) * 1000 * (second ? use : 1))]);
	}
	return { gas, temps };
}

test('a milder year with the same habits reads as stable at equal weather', () => {
	const { gas, temps } = twoYears(2);
	const sig = heatingSignature(gas, temps, FLAT)!;
	const by = weatherByMonth(gas, temps, sig);
	const jan = by.get('2026-01')!;
	const ch = changes(jan)!;
	assert.ok(ch.raw < -0.1, `raw ${ch.raw}`);
	assert.ok(Math.abs(ch.normal) < 0.01, `normal ${ch.normal}`);
	assert.ok(jan.dju < jan.djuBefore);
	const insight = weatherInsight({ energy: 'gas', comparison: combineComparisons(['2025-12', '2026-01', '2026-02'].map((m) => by.get(m)!)), sig, price: 0.1, year: yearKwh(gas), money })!;
	assert.equal(insight.tone, 'info');
	assert.match(insight.text, /^Gaz stable à météo égale/);
	assert.equal(insight.euros, undefined);
});

test('using 10 % more at the same temperatures warns with the euros a year at stake', () => {
	const { gas, temps } = twoYears(0, 1.1);
	const sig = heatingSignature(gas, temps, FLAT)!;
	const c = combineComparisons([...weatherByMonth(gas, temps, sig).entries()].filter(([m]) => m >= '2025-10').map(([, c]) => c))!;
	const ch = changes(c)!;
	assert.ok(Math.abs(ch.normal - 0.1) < 0.03, `normal ${ch.normal}`);
	const insight = weatherInsight({ energy: 'gas', comparison: c, sig, price: 0.1, year: 10_000, money })!;
	assert.equal(insight.tone, 'warn');
	assert.match(insight.text, /^Gaz à météo égale : \+\d+ %/);
	assert.ok(insight.euros! > 50 && insight.euros! < 130, `euros ${insight.euros}`);
	assert.match(insight.detail!, /DJU/);
});

test('a colder year with less gas used is a saving at equal weather', () => {
	const { gas, temps } = twoYears(-2, 0.85);
	const sig = heatingSignature(gas, temps, FLAT)!;
	const jan = weatherByMonth(gas, temps, sig).get('2026-01')!;
	const insight = weatherInsight({ energy: 'gas', comparison: jan, sig, price: 0.1, year: 10_000, money })!;
	assert.equal(insight.tone, 'good');
	assert.ok(changes(jan)!.normal < -0.1);
	assert.match(changeLabel(jan)!, /^−\d+ % \(brut [+−]?\d+ %\)$/);
});

test('too few paired days or a loose signature give no insight', () => {
	const { gas, temps } = twoYears(0);
	const sig = heatingSignature(gas, temps, FLAT)!;
	const by = weatherByMonth(gas.filter(([d]) => d < '2025-10-07'), temps, sig);
	assert.equal(by.get('2025-10'), undefined);
	const jan = weatherByMonth(gas, temps, sig).get('2026-01')!;
	assert.equal(weatherInsight({ energy: 'gas', comparison: jan, sig: { ...sig, r2: 0.1 }, price: 0.1, year: 1, money }), null);
	assert.equal(weatherInsight({ energy: 'gas', comparison: { ...jan, days: 10 }, sig, price: 0.1, year: 1, money }), null);
});

test('helpers: expected day, year before, year kWh, electric signature only for electric heating', () => {
	const sig = { base: 6, water: 6, cooking: 0, slope: 3, threshold: 16, r2: 1, days: 1, outliers: 0, persons: 2, gasWater: false };
	assert.equal(expectedDay(sig, 10), 24);
	assert.equal(expectedDay(sig, 20), 6);
	assert.equal(yearBeforeDay('2026-03-01'), '2025-03-01');
	assert.equal(yearBeforeDay('2028-02-29'), null);
	assert.equal(yearKwh([['2026-01-01', 1000]]), null);
	const { gas, temps } = twoYears(0);
	assert.ok(Math.abs(yearKwh(gas)! - gas.slice(-365).reduce((s, [, wh]) => s + wh, 0) / 1000) < 1e-6);
	assert.equal(electricSignature(gas, temps, { heating: 'gas' }), null);
	assert.ok(electricSignature(gas, temps, { heating: 'electric' })!.slope > 2.5);
});
