import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PdfLine } from '../src/lib/pdfNatixis';
import { optionKey, readEnergyContract, readEnergyInvoice } from '../src/lib/pdfEnergy';
import { billedGasMonths, billingMode, contractTariff, debitLedger, energyMonths, gasSettlement, nextInvoiceEstimate, priceDrift, type Reading, type StoredInvoice } from '../src/lib/linky';
import { realFolder } from './fichiers-reels';

const line = (text: string): PdfLine => ({ y: 0, items: [{ x: 0, str: text }], text });
const row = (...cells: string[]): PdfLine => ({ y: 0, items: cells.map((str, i) => ({ x: i * 45, str })), text: cells.join(' ') });

const SAMPLE: PdfLine[][] = [
	[
		line('Espace client : www.ekwateur.fr'),
		line("Facture d'électricité du 15/03/2026"),
		line('nºXYZ260000001 - (détail au verso)'),
		line('Total facture TTC 103,17 €'),
		line('Ce montant sera prélevé sur votre compte bancaire le'),
		line('29/03/2026'),
		line('Tarif : Base'),
		line('Puissance souscrite : 9 kVA'),
		row('12/01/26', '12/02/26'),
		row('12/02/26', '12/03/26'),
		row('498', '512'),
		line('Date prochaine facture vers le 12/04/2026')
	],
	[
		line("Abonnement d'électricité du 12/02/2026 au 11/03/2026 28 jour(s) 152,40 €/année 11,69"),
		line('Consommation Base du 12/02/2026 au 11/03/2026 512 kWh 0,1312 €/kWh 67,17'),
		line("Accise sur l'électricité du 12/02/2026 au 11/03/2026 512 kWh 0,0227 €/kWh 11,62"),
		line("Contribution Tarifaire d'Acheminement (CTA) du 12/02/2026 au 11/03/2026 9,10 € 15 % 1,37"),
		line('TVA à taux normal 91,75 € 20,00 % 18,35'),
		line('Total facture TTC 103,17 €')
	]
];

test('an electricity invoice gives the taxed kWh price, the monthly subscription and the billed period', () => {
	const inv = readEnergyInvoice(SAMPLE);
	assert.ok(!('error' in inv));
	assert.equal(inv.supplier, 'ekWateur');
	assert.equal(inv.number, 'XYZ260000001');
	assert.equal(inv.date, '2026-03-15');
	assert.equal(inv.debitDate, '2026-03-29');
	assert.equal(inv.total, 103.17);
	assert.deepEqual([inv.from, inv.to, inv.kwh], ['2026-02-12', '2026-03-11', 512]);
	assert.equal(inv.kwhPrice, Math.round((0.1312 + 0.0227) * 1.2 * 10_000) / 10_000);
	assert.equal(inv.monthly, Math.round((152.4 / 12 + (1.37 / 28) * (365 / 12)) * 1.2 * 100) / 100);
	assert.deepEqual([inv.option, inv.power, inv.nextInvoice], ['Base', 9, '2026-04-12']);
	assert.deepEqual(inv.history, [
		{ from: '2026-01-12', to: '2026-02-12', kwh: 498 },
		{ from: '2026-02-12', to: '2026-03-12', kwh: 512 }
	]);
	assert.ok('error' in readEnergyInvoice([[line('Relevé de compte'), line('Total 12,00 €')]]));
});

test('typographic apostrophes, no-break spaces, a price change inside the period and a credit note are read', () => {
	const inv = readEnergyInvoice([
		[
			line('Facture d’électricité du 15/08/2026'),
			line('Total facture TTC −12,34 €'),
			line("Abonnement d’électricité du 12/07/2026 au 31/07/2026 20 jour(s) 140,00 €/année 7,67"),
			line("Abonnement d’électricité du 01/08/2026 au 11/08/2026 11 jour(s) 152,40 €/année 4,57"),
			line('Consommation Base du 12/07/2026 au 11/08/2026 1\u00a0204 kWh 0,1312 €/kWh 157,96'),
			line("Accise sur l’électricité du 12/07/2026 au 31/07/2026 776 kWh 0,0211 €/kWh 16,37"),
			line("Accise sur l’électricité du 01/08/2026 au 11/08/2026 428 kWh 0,0227 €/kWh 9,83"),
			line("Contribution Tarifaire d’Acheminement (CTA) du 12/07/2026 au 11/08/2026 9,10 € 15 % 1,37"),
			line('TVA à taux normal 191,29 € 20,00 % 38,26')
		]
	]);
	assert.ok(!('error' in inv));
	assert.equal(inv.total, -12.34);
	assert.equal(inv.kwh, 1204);
	assert.equal(inv.kwhPrice, Math.round((0.1312 + 0.0227) * 1.2 * 10_000) / 10_000);
	assert.equal(inv.monthly, Math.round((152.4 / 12 + (1.37 / 31) * (365 / 12)) * 1.2 * 100) / 100);
});

const invoice = (number: string, total: number, debitDate: string | undefined, to = '2026-03-11'): StoredInvoice => ({
	supplier: 'ekWateur',
	number,
	date: '2026-03-15',
	...(debitDate ? { debitDate } : {}),
	total,
	from: '2026-02-12',
	to,
	kwh: 512,
	kwhPrice: 0.1847,
	monthly: 17.03
});

test('each invoice is tied to its debit; leftovers and missing debits stand out', () => {
	const rows = debitLedger(
		[
			{ date: '2026-03-30', amount: 103.17, account: 'cm-a' },
			{ date: '2026-04-28', amount: 88, account: 'cm-a' },
			{ date: '2026-06-02', amount: 45.5, account: 'cm-b' },
			{ date: '2026-06-05', amount: -12.3, account: 'cm-b' }
		],
		[invoice('A1', 103.17, '2026-03-29'), invoice('A2', 87.26, '2026-04-29'), invoice('A3', 87.26, '2026-05-29'), invoice('A4', 87.26, '2026-07-05')],
		'2026-07-01'
	);
	assert.deepEqual(
		rows.map((r) => [r.date, r.status, r.invoice?.number ?? null]),
		[
			['2026-07-05', 'pending', 'A4'],
			['2026-06-05', 'no-invoice', null],
			['2026-06-02', 'no-invoice', null],
			['2026-05-29', 'missing-debit', 'A3'],
			['2026-04-28', 'amount', 'A2'],
			['2026-03-30', 'ok', 'A1']
		]
	);
});

test('an exact amount is settled before a near one can take it', () => {
	const a = { ...invoice('B1', 80.4, undefined), date: '2026-03-15' };
	const b = { ...invoice('B2', 82.13, '2026-04-20'), date: '2026-04-15' };
	const rows = debitLedger([{ date: '2026-03-29', amount: 95.6 }, { date: '2026-04-20', amount: 82.13 }], [a, b], '2026-10-26');
	assert.deepEqual(rows.map((r) => [r.date, r.status, r.invoice?.number ?? null]), [['2026-04-20', 'ok', 'B2'], ['2026-03-29', 'amount', 'B1']]);
});

test('billing mode: chosen by hand, yearly with a fixed instalment, monthly otherwise', () => {
	const fixed = ['04', '05', '06', '07', '08', '09'].map((m) => ({ date: `2026-${m}-09`, amount: 61.5 }));
	assert.equal(billingMode({}, fixed, '2026-10-26'), 'yearly');
	assert.equal(billingMode({ billing: 'monthly' }, fixed, '2026-10-26'), 'monthly');
	assert.equal(billingMode({ billing: 'yearly' }, [], '2026-10-26'), 'yearly');
	assert.equal(billingMode({}, [], '2026-10-26'), 'monthly');
});

test('the next invoice adds the readings since the last billed period at its tariff', () => {
	const readings: Reading[] = Array.from({ length: 12 }, (_, i) => [`2026-03-${String(9 + i).padStart(2, '0')}`, 10_000]);
	const n = nextInvoiceEstimate(readings, invoice('A1', 103.17, '2026-03-29'))!;
	assert.deepEqual([n.from, n.through, n.days, n.kwh], ['2026-03-12', '2026-03-20', 9, 90]);
	assert.equal(n.amount, Math.round((90 * 0.1847 + (17.03 * 12 * 9) / 365) * 100) / 100);
	assert.equal(nextInvoiceEstimate(readings, undefined), null);
	assert.equal(nextInvoiceEstimate(readings, invoice('A1', 103.17, undefined, '2026-04-01')), null);
});

test('real invoices imported in the app are read (structure only)', async (t) => {
	const files = (await realFolder('energie', '.pdf')).filter((f) => !f.nom.startsWith('contrat-'));
	if (!files.length) return t.skip('no invoice in the vault');
	const { extractPdfPages } = await import('../src/lib/pdfNatixis');
	for (const f of files) {
		const inv = readEnergyInvoice(await extractPdfPages(f.contenu.buffer.slice(f.contenu.byteOffset, f.contenu.byteOffset + f.contenu.byteLength)));
		assert.ok(!('error' in inv), f.nom);
		assert.ok(inv.kwh > 0 && inv.kwhPrice > 0.05 && inv.kwhPrice < 1 && inv.monthly > 0 && inv.total > 0, f.nom);
		assert.ok(inv.from < inv.to && inv.history.every((h) => h.from < h.to && h.kwh >= 0), f.nom);
	}
});

test('a contract annex gives the agreed prices from its date (later pair of a before/after grid)', () => {
	const c = readEnergyContract([
		[
			line('Votre contrat'),
			line('E-STD-FIX-EXEMPLE-BASE'),
			line('Détails de la proposition de'),
			line('renouvellement au 01/02/2026'),
			line('Contrat n° E000000001'),
			line('Option tarifaire : Base'),
			row('Jusqu’au', 'A partir du'),
			row('Abonnement mensuel', '12,37 €', '16,42 €', '11,29 €', '15,11 €', '-1,08 € soit -8,73 %'),
			row('kWh Base', '0,1176 €', '0,1792 €', '0,1163 €', '0,1777 €'),
			line('Consommation annuelle de référence prise en compte : 4 812 kWh'),
			line('Facture annuelle après évolution : 1 034,57 € TTC')
		]
	]);
	assert.ok(!('error' in c));
	assert.deepEqual(c, {
		supplier: 'Fournisseur',
		number: 'E000000001',
		offer: 'E-STD-FIX-EXEMPLE-BASE',
		since: '2026-02-01',
		option: 'Base',
		monthlyHT: 11.29,
		monthlyTTC: 15.11,
		kwh: { base: { ht: 0.1163, ttc: 0.1777 } },
		referenceKwh: 4812,
		yearBudget: 1034.57
	});
	assert.ok('error' in readEnergyContract(SAMPLE));
});

test('a billed price above the contract is flagged with its yearly cost, a matching one is not', () => {
	const contract = { supplier: 'ekWateur', number: 'E1', since: '2026-02-01', monthlyHT: 11.29, monthlyTTC: 15.11, kwh: { base: { ht: 0.1163, ttc: 0.1777 } } };
	const billed = { ...invoice('A9', 103.17, undefined), from: '2026-03-12', supplyHT: { base: 0.1218 }, subscriptionYearHT: 137.04 };
	const d = priceDrift(contract, [billed], 4000)!;
	assert.equal(Math.round(d.kwhGap! * 1000), Math.round((0.1218 / 0.1163 - 1) * 1000));
	assert.equal(Math.round(d.subscriptionGap! * 1000), Math.round((137.04 / 12 / 11.29 - 1) * 1000));
	assert.equal(d.perYear, Math.round(((0.1218 - 0.1163) * 4000 + (137.04 / 12 - 11.29) * 12) * 1.2 * 100) / 100);
	assert.equal(priceDrift(contract, [{ ...billed, supplyHT: { base: 0.1163 }, subscriptionYearHT: 11.29 * 12 }], 4000), null);
	assert.equal(priceDrift(contract, [{ ...billed, from: '2026-01-12' }], 4000), null);
});

test('drift: another supplier, a lower price or a differently worded single option', () => {
	const contract = { supplier: 'ekWateur', number: 'E1', since: '2026-02-01', monthlyHT: 11.29, monthlyTTC: 15.11, kwh: { base: { ht: 0.1163, ttc: 0.1777 } } };
	const billed = { ...invoice('A9', 103.17, undefined), from: '2026-03-12', supplyHT: { base: 0.1218 } };
	assert.equal(priceDrift(contract, [{ ...billed, supplier: 'EDF' }], 4000), null);
	assert.equal(priceDrift(contract, [{ ...billed, supplyHT: { base: 0.1101 } }], 4000), null);
	const worded = priceDrift(contract, [{ ...billed, supplyHT: { "d'electricite": 0.1218 } }], 4000)!;
	assert.deepEqual([worded.option, worded.agreedOption, worded.subscriptionGap], ["d'electricite", 'base', undefined]);
});

test('options: Tempo colours stay apart, HP/HC contracts price at the mean, « à partir du » dates a contract', () => {
	assert.deepEqual(['kWh Bleu HP', 'kWh Rouge Heures creuses', 'Heures pleines', 'Base', 'Blanc'].map(optionKey), ['bleu-hp', 'rouge-hc', 'hp', 'base', 'blanc']);
	assert.equal(contractTariff({ supplier: 'x', number: 'E1', since: '2026-02-01', monthlyHT: 11.29, monthlyTTC: 15.11, kwh: { hp: { ht: 0.14, ttc: 0.2146 }, hc: { ht: 0.1, ttc: 0.1696 } } }).kwh, 0.1921);
	const c = readEnergyContract([[line('Prix applicables à partir du 01/02/2026'), row('Abonnement mensuel', '11,29 €', '15,11 €'), row('kWh Base', '0,1163 €', '0,1777 €')]]);
	assert.ok(!('error' in c));
	assert.deepEqual([c.since, c.monthlyHT, c.kwh.base], ['2026-02-01', 11.29, { ht: 0.1163, ttc: 0.1777 }]);
});

const GAS: PdfLine[][] = [
	[
		line("Point de Comptage et d'Estimation (PCE) : 00000000000000"),
		line('Facture de gaz du 20/11/2030'),
		line('n°GQX300000001 - (détail au verso)'),
		line("Date d'échéance du contrat : 07/12/2031 Total facture TTC 1 234,56 €"),
		line('Votre nouvel échéancier'),
		line('Référence Unique de Mandat : XX0000 12/2030 98,76 €'),
		line('01/2031 98,76 €'),
		line('02/2031 98,76 €'),
		line('Prochain relevé - Date prochaine facture vers le 10/11/2031'),
		line('Réel du 07/12/2029 1 000 Réel du 31/12/2029 1 200 200 11,20 2 240'),
		line('Réel du 01/01/2030 1 200 Réel du 10/01/2030 1 300 100 11,30 1 130'),
		line('Estimé du 25/01/2030 1 300 Réel du 03/02/2030 1 310 10 11,00 110')
	],
	[
		line('Abonnement de gaz du 07/12/2029 au 31/07/2030 237 jour(s) 210,00 €/année 136,36'),
		line('Abonnement de gaz du 01/08/2030 au 07/11/2030 99 jour(s) 240,00 €/année 65,10'),
		line('Consommation Base du 07/12/2029 au 31/03/2030 9876 kWh 0,05000 €/kWh 493,80'),
		line('Consommation Base du 01/04/2030 au 07/11/2030 2345 kWh 0,06000 €/kWh 140,70'),
		line('Accise sur les gaz naturels du 01/08/2030 au 07/11/2030 2 345 kWh 0,01600 €/kWh 37,52'),
		line("Contribution Tarifaire d'Acheminement - Distribution (CTA) du 07/12/2029 au 98,10 € 20,8 % 20,40"),
		line('31/07/2030'),
		line("Contribution Tarifaire d'Acheminement - Transport (CTA) du 01/08/2030 au 40,00 € 3,9 % 1,56"),
		line('07/11/2030'),
		line('TVA à taux réduit 150,00 € 5,50 % 8,25'),
		line('TVA à taux normal 1 000,00 € 20,00 % 200,00')
	]
];

test('a yearly gas invoice gives the latest kWh price, the billed months and the instalment plan', () => {
	const inv = readEnergyInvoice(GAS);
	assert.ok(!('error' in inv));
	assert.equal(inv.energy, 'gas');
	assert.equal(inv.number, 'GQX300000001');
	assert.equal(inv.total, 1234.56);
	assert.deepEqual([inv.from, inv.to, inv.kwh, inv.nextInvoice], ['2029-12-07', '2030-11-07', 9876 + 2345, '2031-11-10']);
	assert.equal(inv.kwhPrice, Math.round((0.06 + 0.016) * 1.2 * 10_000) / 10_000);
	assert.equal(inv.monthly, Math.round((240 / 12 + (21.96 / 336) * (365 / 12)) * 1.2 * 100) / 100);
	assert.deepEqual(inv.months, [
		{ month: '2029-12', kwh: 2240, days: 25 },
		{ month: '2030-01', kwh: 1130 + 77, days: 17 },
		{ month: '2030-02', kwh: 33, days: 3 }
	]);
	assert.deepEqual(inv.schedule, [
		{ month: '2030-12', amount: 98.76 },
		{ month: '2031-01', amount: 98.76 },
		{ month: '2031-02', amount: 98.76 }
	]);
	assert.equal((readEnergyInvoice(SAMPLE) as { energy?: string }).energy, undefined);
});

const gasInvoice = (months: StoredInvoice['months']): StoredInvoice => ({
	energy: 'gas',
	supplier: 'ekWateur',
	number: 'GQX300000001',
	date: '2030-11-20',
	total: 1234.56,
	from: '2029-11-08',
	to: '2030-11-07',
	kwh: 7000,
	kwhPrice: 0.1,
	monthly: 20,
	nextInvoice: '2031-11-10',
	...(months ? { months } : {}),
	schedule: Array.from({ length: 11 }, (_, i) => ({ month: `2031-${String(i + 1).padStart(2, '0')}`, amount: 98.76 }))
});

test('the gas settlement prices the year after the invoice from readings, then last year, against the plan', () => {
	const days = (from: string, n: number, wh: number): Reading[] => Array.from({ length: n }, (_, i) => [new Date(Date.parse(`${from}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10), wh]);
	const lastYear = Array.from({ length: 11 }, (_, i) => {
		const month = `2030-${String(i + 1).padStart(2, '0')}`;
		const n = i === 10 ? 7 : new Date(Date.UTC(2030, i + 1, 0)).getUTCDate();
		return { month, kwh: 20 * n, days: n };
	});
	const s = gasSettlement(gasInvoice(lastYear), days('2030-11-08', 54, 10_000), { kwh: 0.1, monthly: 20, label: '' });
	assert.ok(s);
	assert.deepEqual([s.from, s.to, s.due, s.readDays, s.estimatedDays], ['2030-11-08', '2031-11-07', '2031-11-10', 54, 311]);
	assert.ok(Math.abs(s.kwh - (54 * 10 + 311 * 20)) < 1e-6);
	assert.equal(s.cost, 916);
	assert.equal(s.planned, 1086.36);
	assert.equal(s.balance, -170.36);
	assert.equal(gasSettlement(gasInvoice(undefined), [], { kwh: 0.1, monthly: 20, label: '' }), null);
	assert.equal(gasSettlement({ ...gasInvoice(lastYear), schedule: undefined }, [], { kwh: 0.1, monthly: 20, label: '' }), null);
});

test('billed gas months fill the months without readings, a newer invoice winning', () => {
	const older = { ...gasInvoice([{ month: '2030-10', kwh: 300, days: 31 }, { month: '2030-11', kwh: 50, days: 7 }]), number: 'GQX290000001', date: '2029-11-20' };
	const newer = gasInvoice([{ month: '2030-11', kwh: 70, days: 7 }, { month: '2030-12', kwh: 999, days: 31 }]);
	const billed = billedGasMonths([newer, older, { ...newer, energy: undefined, number: 'XYZ1', months: [{ month: '2030-09', kwh: 1, days: 1 }] }]);
	assert.deepEqual(billed.map((m) => [m.month, m.kwh]), [['2030-10', 300], ['2030-11', 70], ['2030-12', 999]]);
	const months = energyMonths([['2030-12-01', 5000]], [], undefined, billed);
	assert.deepEqual(months.map((m) => [m.month, m.kwh, m.days, !!m.billed]), [['2030-10', 300, 31, true], ['2030-11', 70, 7, true], ['2030-12', 5, 1, false]]);
	assert.equal(months[0]!.complete, true);
});
