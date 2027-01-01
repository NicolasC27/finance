import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays } from '../src/lib/linky';
import type { HeatingSignature } from '../src/lib/gasUses';
import type { MieleCycle } from '../src/lib/miele';
import { dayAhead, dryerOf, dryingDayInsight, laundryInsight, offPeakPrices, parseWeekForecast, priceOption, sanitizeForecastDays, weekAhead, weekAheadInsight, type DayForecast } from '../src/lib/weekAhead';

const money = (n: number) => `${n.toFixed(2)} €`;
const SIG: HeatingSignature = { base: 6, water: 6, cooking: 0, slope: 3, threshold: 16, r2: 0.9, days: 300, outliers: 0, persons: 2, gasWater: false };
const TODAY = '2026-11-10';

function week(t: number, rain = 0): Record<string, DayForecast> {
	return Object.fromEntries(Array.from({ length: 7 }, (_, k) => [addDays(TODAY, k), { t, rain }]));
}
function past(t: number): Record<string, number> {
	return Object.fromEntries(Array.from({ length: 40 }, (_, k) => [addDays(TODAY, -40 + k), t]));
}

test('parseWeekForecast keeps the days with a temperature, rain when given', () => {
	const json = { daily: { time: ['2026-11-10', '2026-11-11', 'x'], temperature_2m_mean: [8.04, null, 3], precipitation_sum: [1.26, 0, 0] } };
	assert.deepEqual(parseWeekForecast(json), { '2026-11-10': { t: 8, rain: 1.3 } });
	assert.deepEqual(parseWeekForecast({ daily: { time: ['2026-11-10'], temperature_2m_mean: [5] } }), { '2026-11-10': { t: 5, rain: null } });
	assert.deepEqual(parseWeekForecast(null), {});
	assert.deepEqual(sanitizeForecastDays({ '2026-11-10': { t: 5, rain: 2 }, bad: { t: 1 }, '2026-11-11': { t: 'x' } }), { '2026-11-10': { t: 5, rain: 2 } });
});

test('a colder week ahead calls for more gas than the last one', () => {
	const w = weekAhead(SIG, week(6), past(10), TODAY)!;
	assert.equal(w.days, 7);
	assert.equal(w.next, 7 * (6 + 3 * 10));
	assert.equal(w.last, 7 * (6 + 3 * 6));
	assert.equal(w.heatingNext - w.heatingLast, 7 * 3 * 4);
	const i = weekAheadInsight('gas', w, 0.1, money)!;
	assert.equal(i.tone, 'warn');
	assert.equal(i.text, 'Froid annoncé : ≈ +8.40 € de gaz cette semaine');
	assert.equal(i.euros, undefined);
	assert.match(i.detail!, /6 °C en moyenne contre 10 °C/);
	const mild = weekAheadInsight('gas', weekAhead(SIG, week(12), past(8), TODAY)!, null, money)!;
	assert.equal(mild.tone, 'good');
	assert.match(mild.text, /^Redoux annoncé : ≈ −84 kWh de gaz/);
});

test('same weather is info; no heating on either side, too few days or stale temperatures give nothing', () => {
	assert.equal(weekAheadInsight('gas', weekAhead(SIG, week(9), past(9), TODAY)!, 0.1, money)!.tone, 'info');
	assert.equal(weekAheadInsight('gas', weekAhead(SIG, week(20), past(22), TODAY)!, 0.1, money), null);
	const four = Object.fromEntries(Object.entries(week(5)).slice(0, 4));
	assert.equal(weekAhead(SIG, four, past(9), TODAY), null);
	const old = Object.fromEntries(Object.entries(past(9)).slice(0, 20));
	assert.equal(weekAhead(SIG, week(5), old, TODAY), null);
});

test('price option from the option keys or the wording', () => {
	assert.equal(priceOption(['hp', 'hc']), 'offpeak');
	assert.equal(priceOption(['base']), 'base');
	assert.equal(priceOption(['bleu-hp', 'bleu-hc', 'rouge-hp']), 'tempo');
	assert.equal(priceOption([], 'Heures creuses'), 'offpeak');
	assert.equal(priceOption([], 'Tempo'), 'tempo');
	assert.equal(priceOption([]), 'unknown');
	assert.deepEqual(offPeakPrices({ supplier: 's', number: 'n', since: '2026-01-01', monthlyHT: 1, monthlyTTC: 1, kwh: { hp: { ht: 0.1, ttc: 0.22 }, hc: { ht: 0.08, ttc: 0.17 } } }), { peak: 0.22, offPeak: 0.17 });
	assert.equal(offPeakPrices(null), null);
});

const WASHER = { name: 'Lave-linge', type: 'Lave-linge' };
const DRYER = { name: 'Sèche-linge', type: 'Sèche-linge' };
const PRICES = { peak: 0.22, offPeak: 0.17 };
const cycle = (name: string, start: Date, kwh: number): MieleCycle => ({ device: name, name, program: 'Coton', start: start.toISOString(), end: start.toISOString(), kwh, liters: null });

test('laundry: wait for the off-peak hours, or now when inside them; Base says the hour does not matter; nothing with Tempo', () => {
	const evening = new Date(2026, 10, 10, 19, 0);
	const i = laundryInsight({ option: 'offpeak', range: [44, 12], now: evening, prices: PRICES, appliances: [WASHER, DRYER], cycles: [], money })!;
	assert.equal(i.text, 'Lave-linge et Sèche-linge : attendre 22 h (heures creuses jusqu’à 6 h)');
	assert.match(i.detail!, /lavage \+ séchage \(3,3 kWh typiques\)/);
	const night = laundryInsight({ option: 'offpeak', range: [44, 13], now: new Date(2026, 10, 10, 23, 15), prices: PRICES, appliances: [], cycles: [], money })!;
	assert.equal(night.text, 'Lessive : c’est l’heure creuse jusqu’à 6 h 30');
	assert.equal(laundryInsight({ option: 'base', range: [44, 12], now: evening, prices: PRICES, appliances: [], cycles: [], money }), null);
	assert.equal(laundryInsight({ option: 'tempo', range: [44, 12], now: evening, prices: PRICES, appliances: [], cycles: [], money }), null);
	assert.match(laundryInsight({ option: 'unknown', range: [44, 12], now: evening, prices: PRICES, appliances: [], cycles: [], money })!.detail!, /Option tarifaire inconnue/);
});

test('laundry: logged peak-hour cycles give the euros a year to save', () => {
	const now = new Date(2026, 10, 10, 12, 0);
	const cycles = Array.from({ length: 10 }, (_, k) => cycle('Lave-linge', new Date(2026, 10, 10 - 3 * k - 1, k < 6 ? 18 : 23, 0), 1));
	const i = laundryInsight({ option: 'offpeak', range: [44, 12], now, prices: PRICES, appliances: [WASHER], cycles, money })!;
	assert.match(i.detail!, /6 des 10 cycles relevés/);
	assert.match(i.detail!, /1 kWh mesurés/);
	const expected = (6 * 1 * 0.05 * 365) / 30;
	assert.ok(Math.abs(i.euros! - expected) < 1e-6, `euros ${i.euros}`);
});

test('drying day: the warmest dry day of the week, with a dryer only', () => {
	const now = new Date(2026, 4, 10, 15, 0);
	const today = '2026-05-10';
	const forecast: Record<string, DayForecast> = { '2026-05-10': { t: 22, rain: 0 }, '2026-05-11': { t: 16, rain: 0 }, '2026-05-12': { t: 19, rain: 4 }, '2026-05-13': { t: 18, rain: 0.2 } };
	const dryer = dryerOf([DRYER], [cycle('Sèche-linge', new Date(2026, 4, 1), 1.6)], undefined)!;
	assert.deepEqual(dryer, { name: 'Sèche-linge', kwh: 1.6 });
	const i = dryingDayInsight(forecast, now, today, dryer, 0.2, money)!;
	assert.equal(i.text, 'Sèche-linge : mercredi s’annonce sec et doux (18 °C), étendre plutôt');
	assert.match(i.detail!, /0\.32 €/);
	assert.equal(dryingDayInsight(forecast, new Date(2026, 4, 10, 9, 0), today, dryer, 0.2, money)!.text.includes('aujourd’hui'), true);
	assert.equal(dryingDayInsight(forecast, now, today, null, 0.2, money), null);
	assert.equal(dryerOf([WASHER], [], undefined), null);
	assert.deepEqual(dryerOf([], [], true), { name: 'Sèche-linge', kwh: 2.5 });
});

test('dayAhead: one forecast day through the signature, null without forecast', () => {
	assert.deepEqual(dayAhead(SIG, week(6), past(10), TODAY), { kwh: 6 + 3 * 10, t: 6 });
	assert.equal(dayAhead(SIG, week(6), past(10), addDays(TODAY, 9)), null);
});
