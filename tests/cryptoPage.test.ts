import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseKrakenLedgerText } from '../src/lib/csvKraken';
import { applyPerfEntries, computePerformance, emptyPerf } from '../src/lib/krakenPerf';
import { computeTaxReport, simulateSale, type TaxReport } from '../src/lib/cryptoTax';
import { eachDay, portfolioValueByDay } from '../src/lib/cryptoValue';

/** Crypto page review (2026-11-01): daily portfolio curve, account transfers, « Si je vends aujourd'hui ». */

const HEADER = '"txid","refid","time","type","subtype","aclass","wallet","asset","wallet2","amount","fee","balance"';
const ledger = (rows: string) => parseKrakenLedgerText(`${HEADER}\n${rows}\n`).entries;
const day = (iso: string) => new Date(`${iso}T12:00:00`).getTime();

const report = (remainingCost: number, year?: { year: number; totalProceeds: number; netGain: number }): TaxReport => ({
	warnings: [],
	remainingCost,
	years: year ? [{ ...year, cessions: [], exempt: year.totalProceeds <= 305, taxEstimate: 0, rate: 0.3 }] : []
});

test('sale simulation: gain = PC − PTA × PC / VG, exempt while the year stays under 305 €', () => {
	const s = simulateSale(report(6000), 10_000, 200, 2025)!;
	assert.equal(s.fraction, 120);
	assert.equal(s.gain, 80);
	assert.equal(s.yearProceeds, 200);
	assert.equal(s.exempt, true);
	assert.equal(s.extraTax, 0);
	assert.equal(s.headroom, 305);
});

test('sale simulation: crossing 305 € taxes the gains already made this year too', () => {
	const s = simulateSale(report(6000, { year: 2025, totalProceeds: 250, netGain: 40 }), 10_000, 100, 2025)!;
	assert.equal(s.gain, 40);
	assert.equal(s.yearProceeds, 350);
	assert.equal(s.exempt, false);
	assert.equal(s.taxBefore, 0);
	assert.equal(s.taxAfter, 25.12);
	assert.equal(s.extraTax, 25.12);
	assert.equal(s.headroom, 55);
});

test('sale simulation: a loss lowers the tax of a taxable year; amount capped at the portfolio value', () => {
	const s = simulateSale(report(15_000, { year: 2025, totalProceeds: 2000, netGain: 600 }), 10_000, 1000, 2025)!;
	assert.equal(s.gain, -500);
	assert.equal(s.taxBefore, 188.4);
	assert.equal(s.taxAfter, 31.4);
	assert.equal(s.extraTax, -157);
	assert.equal(s.headroom, 0);
	const all = simulateSale(report(4000), 10_000, 25_000, 2025)!;
	assert.equal(all.proceeds, 10_000);
	assert.equal(all.gain, 6000);
	assert.equal(simulateSale(report(4000), 10_000, 0, 2025), null);
	assert.equal(simulateSale(report(4000), 0, 100, 2025), null);
});

test('sale simulation: the remaining PTA comes from the same engine as the real disposals', () => {
	const entries = ledger(`"L1","R1","2025-01-10 10:00:00","trade","","currency","spot","ZEUR","","-1000","0","0"
"L2","R1","2025-01-10 10:00:00","trade","","currency","spot","XXBT","","0.02","0","0.02"
"L3","R2","2025-03-10 10:00:00","trade","","currency","spot","XXBT","","-0.01","0","0.01"
"L4","R2","2025-03-10 10:00:00","trade","","currency","spot","ZEUR","","600","0","600"`);
	const r = computeTaxReport(entries, () => 60_000);
	assert.equal(r.years[0]!.cessions[0]!.gain, 100);
	assert.equal(r.remainingCost, 500);
	const s = simulateSale(r, 800, 400, 2025)!;
	assert.equal(s.gain, 150);
	assert.equal(s.yearProceeds, 1000);
	assert.equal(s.extraTax, 47.1);
});

test('portfolio curve: one value per day, weekly closes before the daily candles, unknown instead of a fake 0', () => {
	const days = eachDay('2026-01-03', '2026-01-11');
	assert.equal(days.length, 9);
	const values = portfolioValueByDay(days, {
		ledger: new Map([
			['BTC', [{ date: '2026-01-01', balance: 0.1 }]],
			['EUR', [{ date: '2026-01-01', balance: 100 }]],
			['NOPRICE', [{ date: '2026-01-01', balance: 5 }]]
		]),
		daily: { BTC: [{ t: day('2026-01-10'), close: 90_000 }] },
		weekly: { BTC: [{ t: day('2025-12-29'), close: 80_000 }, { t: day('2026-01-05'), close: 85_000 }] },
		isFiat: (a) => a === 'EUR',
		toEur: (amount) => amount
	});
	assert.deepEqual(values, [null, 8100, 8100, 8100, 8100, 8100, 8100, 9100, 9100]);
});

test('performance: crypto sent to or received from another Kraken account is an outflow or a contribution', () => {
	const entries = ledger(`"L1","F1","2026-01-01 10:00:00","deposit","","currency","spot","ZEUR","","1000","0","1000"
"L2","R1","2026-01-02 10:00:00","trade","","currency","spot","ZEUR","","-1000","0","0"
"L3","R1","2026-01-02 10:00:00","trade","","currency","spot","SOL","","10","0","10"
"L4","X1","2026-02-01 10:00:00","transfer","useraccounttransfer","currency","spot","SOL","","-4","0","6"
"L5","X2","2026-03-01 10:00:00","transfer","useraccounttransfer","currency","spot","SOL","","1","0","7"`);
	const st = applyPerfEntries(emptyPerf(), entries);
	assert.deepEqual(st.cryptoFlows, [
		{ asset: 'SOL', qty: -4, date: '2026-02-01' },
		{ asset: 'SOL', qty: 1, date: '2026-03-01' }
	]);
	assert.equal(st.costBasis['SOL']!.qty, 6);
	const perf = computePerformance(st, 7 * 100, () => 100);
	assert.equal(perf.withdrawn, 400);
	assert.equal(perf.invested, 1100);
	assert.equal(perf.gain, 0);
});
