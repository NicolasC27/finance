import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareOffers, contractOffer, dayCost, dayEnergies, REGULATED_OFFERS, TRV_TEMPO, type OfferPrices } from '../src/lib/bestOffer';
import { parseTempoDays, tempoSeason, tempoSeasons } from '../src/lib/tempo';
import { cleanTempoRange } from '../server/tempo';
import { addDays, type Reading, type StoredContract } from '../src/lib/linky';

const flat = (w: number) => Array.from({ length: 48 }, () => w);
const NIGHT: [number, number] = [44, 12];
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('tempo seasons run from September to August', () => {
	assert.equal(tempoSeason('2026-08-31'), '2025-2026');
	assert.equal(tempoSeason('2026-09-01'), '2026-2027');
	assert.deepEqual(tempoSeasons('2025-10-01', '2026-10-27'), ['2025-2026', '2026-2027']);
});

test('tempo answer keeps decided days only', () => {
	const days = parseTempoDays([
		{ dateJour: '2026-01-05', codeJour: 3, periode: '2025-2026' },
		{ dateJour: '2026-01-06', codeJour: 0 },
		{ dateJour: 'bad', codeJour: 1 },
		null
	]);
	assert.deepEqual(days, { '2026-01-05': 3 });
	assert.deepEqual(parseTempoDays({ error: 1 }), {});
});

test('tempo range is checked on the server', () => {
	assert.deepEqual(cleanTempoRange('2025-10-01', '2026-10-27'), { start: '2025-10-01', end: '2026-10-27' });
	assert.equal(cleanTempoRange('2026-10-27', '2025-10-01'), null);
	assert.equal(cleanTempoRange('2020-01-01', '2026-10-27'), null);
	assert.equal(cleanTempoRange('2026-1-1', '2026-10-27'), null);
});

test('a curve day is split by the off-peak range and the Tempo hours', () => {
	const days = dayEnergies({ '2026-01-05': flat(1000) }, [], '2026-01-01', '2026-01-31', NIGHT)!;
	assert.equal(days.length, 1);
	const d = days[0]!;
	near(d.kwh, 24);
	near(d.offPeak, 8);
	near(d.early, 6);
	near(d.peak, 16);
	near(d.late, 2);
	assert.equal(d.measured, true);
});

test('days with only a reading take the split of the average curve day', () => {
	const curve = { '2026-01-05': [...flat(0).slice(0, 12).map(() => 2000), ...flat(0).slice(12)] };
	const readings: Reading[] = [['2026-01-05', 999], ['2026-01-06', 10_000], ['2025-01-01', 5000]];
	const days = dayEnergies(curve, readings, '2026-01-01', '2026-01-31', NIGHT)!;
	assert.deepEqual(days.map((d) => d.day), ['2026-01-05', '2026-01-06']);
	const est = days[1]!;
	assert.equal(est.measured, false);
	near(est.kwh, 10);
	near(est.early, 10);
	near(est.offPeak, 10);
	assert.equal(dayEnergies({}, readings, '2026-01-01', '2026-01-31', NIGHT), null);
});

test('tempo prices the night at the colour of the day before', () => {
	const tempo = REGULATED_OFFERS.find((o) => o.kind === 'tempo')!;
	const [d] = dayEnergies({ '2026-01-06': flat(1000) }, [], '2026-01-01', '2026-01-31', NIGHT)!;
	const cost = dayCost(tempo, d!, { '2026-01-05': 3, '2026-01-06': 1 });
	near(cost!, 6 * TRV_TEMPO.offPeak[2] + 16 * TRV_TEMPO.peak[0] + 2 * TRV_TEMPO.offPeak[0]);
	near(dayCost(tempo, d!, { '2026-01-06': 2 })!, 8 * TRV_TEMPO.offPeak[1] + 16 * TRV_TEMPO.peak[1]);
	assert.equal(dayCost(tempo, d!, {}), null);
});

function year(watts: (day: string) => number[]) {
	const curve: Record<string, number[]> = {};
	for (let i = 0; i < 365; i++) {
		const d = addDays('2025-10-27', i);
		curve[d] = watts(d);
	}
	return curve;
}
const allBlue = (from: string, n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [addDays(from, i), 1 as const]));

test('a night-heavy home is cheapest on Tempo with blue days, and the saving is against the current offer', () => {
	const curve = year(() => [...flat(3000).slice(0, 12), ...flat(200).slice(12, 44), ...flat(3000).slice(44)]);
	const days = dayEnergies(curve, [], '2025-10-27', '2026-10-26', NIGHT)!;
	const current: OfferPrices = { kind: 'base', label: 'Ton offre', yearly: 200, kwh: 0.25 };
	const c = compareOffers(days, allBlue('2025-10-26', 366), current)!;
	assert.equal(c.days, 365);
	assert.equal(c.best.id, 'tempo');
	assert.equal(c.tempoMissing, 0);
	assert.deepEqual(c.offers.map((o) => o.id), ['tempo', 'offPeak', 'base', 'current']);
	near(c.saving, c.current.total - c.best.total);
	near(c.current.total, c.kwh * 0.25 + 200, 1e-3);
});

test('without colours Tempo is left out, and a short period is scaled to a year', () => {
	const curve: Record<string, number[]> = {};
	for (let i = 0; i < 73; i++) curve[addDays('2026-08-01', i)] = flat(1000);
	const days = dayEnergies(curve, [], '2025-10-13', '2026-10-12', NIGHT)!;
	const current: OfferPrices = { kind: 'base', label: 'Ton offre', yearly: 0, kwh: 0.2 };
	const c = compareOffers(days, {}, current)!;
	assert.equal(c.tempoMissing, 73);
	assert.ok(!c.offers.some((o) => o.id === 'tempo'));
	near(c.kwh, 24 * 365, 1e-6);
	near(c.current.energy, 24 * 365 * 0.2, 1e-6);
	assert.equal(compareOffers(days.slice(0, 10), {}, current), null);
});

test('a red day costs its own prices and counts in the red share', () => {
	const curve = year(() => flat(1000));
	const days = dayEnergies(curve, [], '2025-10-27', '2026-10-26', NIGHT)!;
	const colours = { ...allBlue('2025-10-26', 366), '2026-01-15': 3 as const };
	const c = compareOffers(days, colours, REGULATED_OFFERS[0]!)!;
	assert.equal(c.redDays, 1);
	near(c.redCost, 6 * TRV_TEMPO.offPeak[0] + 16 * TRV_TEMPO.peak[2] + 2 * TRV_TEMPO.offPeak[2]);
});

test('the contract grid gives the current offer', () => {
	const base: StoredContract = { supplier: 'X', number: '1', since: '2026-01-01', monthlyHT: 10, monthlyTTC: 15, kwh: { base: { ht: 0.15, ttc: 0.19 } } };
	assert.deepEqual(contractOffer(base), { kind: 'base', label: 'Ton offre', yearly: 180, kwh: 0.19 });
	const hphc = { ...base, kwh: { hp: { ht: 0, ttc: 0.22 }, hc: { ht: 0, ttc: 0.16 } } };
	assert.equal(contractOffer(hphc)?.kind, 'offPeak');
	const p = (ttc: number) => ({ ht: 0, ttc });
	const tempo = { ...base, kwh: { 'bleu-hp': p(0.16), 'bleu-hc': p(0.13), 'blanc-hp': p(0.19), 'blanc-hc': p(0.15), 'rouge-hp': p(0.7), 'rouge-hc': p(0.16) } };
	assert.deepEqual(contractOffer(tempo), { kind: 'tempo', label: 'Ton offre', yearly: 180, peak: [0.16, 0.19, 0.7], offPeak: [0.13, 0.15, 0.16] });
	assert.equal(contractOffer({ ...base, kwh: {} }), null);
});

test('a Tempo contract with a day of unknown colour is still compared, that day left out', () => {
	const curve = year(() => flat(1000));
	const days = dayEnergies(curve, [], '2025-10-27', '2026-10-26', NIGHT)!;
	const colours = allBlue('2025-10-26', 366);
	delete colours['2026-01-15'];
	const tempo = REGULATED_OFFERS.find((o) => o.kind === 'tempo')!;
	const c = compareOffers(days, colours, { ...tempo, label: 'Ton offre' })!;
	assert.ok(c);
	assert.equal(c.tempoMissing, 1);
	near(c.current.energy, 24 * 365 * ((6 * TRV_TEMPO.offPeak[0] + 16 * TRV_TEMPO.peak[0] + 2 * TRV_TEMPO.offPeak[0]) / 24), 1e-6);
});
