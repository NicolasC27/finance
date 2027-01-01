import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dpeClassOf, dpeInsights, electricityFactor, energyYear, homeBenchmark } from '../src/lib/dpe';
import { cleanDpeNumber, parseDpeLines } from '../src/lib/dpeRecord';
import { sanitizeHome, addDays, type Reading } from '../src/lib/linky';
import type { HeatingSignature } from '../src/lib/gasUses';

const SIG: HeatingSignature = { base: 6, water: 5, cooking: 1, slope: 2.4, threshold: 16, r2: 0.95, days: 365, outliers: 0, persons: 2, gasWater: true };

/** A year of flat days before 2026-10-01: `elec` and `gas` kWh a day, electricity doubled from November to March. */
function flatYear(elec: number, gas: number): { e: Reading[]; g: Reading[] } {
	const e: Reading[] = [];
	const g: Reading[] = [];
	for (let k = 365; k >= 1; k--) {
		const day = addDays('2026-10-01', -k);
		const m = day.slice(5, 7);
		e.push([day, (m >= '11' || m <= '03' ? 2 : 1) * elec * 1000]);
		g.push([day, gas * 1000]);
	}
	return { e, g };
}

test('the class is the worse of energy and climate, bounds included', () => {
	assert.equal(dpeClassOf(70, 6), 'A');
	assert.equal(dpeClassOf(71, 6), 'B');
	assert.equal(dpeClassOf(66, 13), 'C');
	assert.equal(dpeClassOf(250, 50), 'D');
	assert.equal(dpeClassOf(331, 20), 'F');
	assert.equal(dpeClassOf(500, 20), 'G');
	assert.equal(dpeClassOf(100, 101), 'G');
});

test('the electricity factor follows the 2026 and 2027 arrêtés', () => {
	assert.equal(electricityFactor('2025-12-31'), 2.3);
	assert.equal(electricityFactor('2026-10-27'), 1.9);
	assert.equal(electricityFactor('2027-01-01'), 1.7);
});

test('a gas-heated year: cooking off, PCS to PCI, primary energy and climate per m²', () => {
	const { e, g } = flatYear(6, 20);
	const y = energyYear(e, g, '2026-10-01', { surface: 50 }, SIG)!;
	assert.ok(Math.abs(y.gas - 7300) < 1e-6);
	assert.ok(Math.abs(y.gasHeatWater - 19 * 365) < 1e-6);
	assert.equal(y.elecHeating, 0);
	const b = homeBenchmark(y, 50, '2026-10-01')!;
	const pci = (19 * 365) / 1.11;
	assert.ok(Math.abs(b.ep - pci / 50) < 1e-6);
	assert.ok(Math.abs(b.ghg - (pci * 0.227) / 50) < 1e-6);
	assert.equal(b.cls, 'C');
	assert.equal(homeBenchmark(y, 0, '2026-10-01'), null);
	assert.equal(energyYear(e.slice(0, 200), g, '2026-10-01', undefined, SIG), null);
});

test('electric heating over the summer base and electric hot water per person', () => {
	const { e } = flatYear(6, 0);
	const y = energyYear(e, [], '2026-10-01', { heating: 'electric', hotWater: 'electric', persons: 2 }, null)!;
	const winterDays = e.filter(([d]) => d.slice(5, 7) >= '11' || d.slice(5, 7) <= '03').length;
	assert.ok(Math.abs(y.elecHeating - 6 * winterDays) < 1e-6);
	assert.equal(y.elecWater, 1600);
	const b = homeBenchmark(y, 40, '2026-10-01')!;
	assert.ok(Math.abs(b.ep - ((y.elecHeating + 1600) * 1.9) / 40) < 1e-6);
});

test('insights give the real consumption band next to the declared class', () => {
	const { e, g } = flatYear(6, 20);
	const y = energyYear(e, g, '2026-10-01', undefined, SIG);
	const worse = dpeInsights(y, { surface: 50, dpeClass: 'F' }, SIG, '2026-10-01');
	assert.match(worse[0]!.text, /^Conso réelle : tranche C \(DPE F\) · \d+ kWh\/m²\/an$/);
	assert.equal(worse[0]!.tone, 'good');
	assert.equal(worse.length, 1);
	assert.equal(dpeInsights(y, { surface: 50, dpeClass: 'B' }, SIG, '2026-10-01')[0]!.tone, 'warn');
	assert.match(dpeInsights(y, { surface: 50 }, SIG, '2026-10-01')[0]!.text, /^Conso réelle : tranche C ·/);
	assert.deepEqual(dpeInsights(y, {}, SIG, '2026-10-01'), []);
});

test('the ADEME answer and the DPE number are read safely', () => {
	assert.equal(cleanDpeNumber(' 2600x0000001a '), '2600X0000001A');
	assert.equal(cleanDpeNumber('2600X00000'), null);
	assert.equal(cleanDpeNumber(42), null);
	const r = parseDpeLines({ total: 1, results: [{ numero_dpe: '2600X0000002B', etiquette_dpe: 'C', etiquette_ges: 'C', surface_habitable_logement: 51.5, conso_5_usages_par_m2_ef: 73, conso_5_usages_par_m2_ep: 79, emission_ges_5_usages_par_m2: 14, date_etablissement_dpe: '2030-01-05', type_energie_principale_chauffage: 'Gaz naturel' }] })!;
	assert.deepEqual(r, { number: '2600X0000002B', cls: 'C', ghgCls: 'C', surface: 51.5, efM2: 73, epM2: 79, ghgM2: 14, date: '2030-01-05', heatingEnergy: 'Gaz naturel' });
	assert.equal(parseDpeLines({ total: 0, results: [] }), null);
	assert.equal(parseDpeLines({ results: [{ etiquette_dpe: 'H' }] }), null);
	assert.equal(parseDpeLines(null), null);
});

test('the home questionnaire keeps a valid surface and DPE only', () => {
	assert.deepEqual(sanitizeHome({ surface: 58.25, dpeClass: 'E', dpeNumber: '2600X0000001A', dpeKwhM2: 210.4 }), { surface: 58.3, dpeClass: 'E', dpeNumber: '2600X0000001A', dpeKwhM2: 210 });
	assert.deepEqual(sanitizeHome({ surface: 2, dpeClass: 'H', dpeNumber: 'x', dpeKwhM2: -1 }), {});
});
