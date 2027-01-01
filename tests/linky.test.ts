import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAILY_HISTORY_DAYS, DEFAULT_TARIFF, addDays, dailyHistoryStep, dailyHistoryWindow, detectInstalment, energyMonths, fetchWindows, mergeReadings, parseDaily, periodTotals, prmsOfToken, sanitizeLinky, syncStart, yearlyAdjustment, type Reading } from '../src/lib/linky';
import { dailyConsumption, validRange } from '../server/linky';

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = (sub: unknown) => `${b64url({ alg: 'HS256' })}.${b64url({ sub, exp: 1 })}.c2lnbmF0dXJl`;

const days = (from: string, n: number, wh: number): Reading[] =>
	Array.from({ length: n }, (_, i) => {
		const d = new Date(`${from}T12:00:00Z`);
		d.setUTCDate(d.getUTCDate() + i);
		return [d.toISOString().slice(0, 10), wh];
	});

test('the meters come from the token', () => {
	assert.deepEqual(prmsOfToken(token(['00000000000001', '00000000000002'])), ['00000000000001', '00000000000002']);
	assert.deepEqual(prmsOfToken(token('00000000000003')), ['00000000000003']);
	assert.deepEqual(prmsOfToken(token(['123'])), []);
	assert.deepEqual(prmsOfToken('pas un jeton'), []);
	assert.deepEqual(prmsOfToken('a.b'), []);
});

test('daily answers are read in Wh, days without value skipped', () => {
	const body = {
		pas: 'P1D',
		grandeur: [{ unite: 'Wh', points: [{ d: '2026-01-02', v: '9100' }, { d: '2026-01-01', v: '8400' }, { d: '2026-01-03', v: null }] }]
	};
	assert.deepEqual(parseDaily(body), [['2026-01-01', 8400], ['2026-01-02', 9100]]);
	assert.deepEqual(parseDaily({ interval_reading: [{ date: '2026-01-04', value: '7000' }] }), [['2026-01-04', 7000]]);
	assert.deepEqual(parseDaily(null), []);
});

test('a long range is split into calls of a year at most, end excluded', () => {
	assert.deepEqual(fetchWindows('2024-10-26', '2026-10-26'), [['2024-10-26', '2025-10-26'], ['2025-10-26', '2026-10-26']]);
	assert.deepEqual(fetchWindows('2026-10-20', '2026-10-26'), [['2026-10-20', '2026-10-26']]);
	assert.deepEqual(fetchWindows('2026-10-26', '2026-10-26'), []);
});

test('a sync starts the day after the last reading, two years back the first time', () => {
	assert.equal(syncStart([['2026-10-24', 1]], '2026-10-26'), '2026-10-25');
	assert.equal(syncStart([], '2026-10-26'), '2024-10-26');
	assert.deepEqual(mergeReadings([['2026-01-02', 1], ['2026-01-01', 2]], [['2026-01-02', 3]]), [['2026-01-01', 2], ['2026-01-02', 3]]);
});

test('the server accepts only a forward range of three years at most', () => {
	assert.deepEqual(validRange('2026-10-01', '2026-10-26'), { start: '2026-10-01', end: '2026-10-26' });
	assert.equal(validRange('2026-10-26', '2026-10-26'), null);
	assert.equal(validRange('2020-01-01', '2026-10-26'), null);
	assert.equal(validRange('2026-13-01', '2026-10-26'), null);
	assert.equal(validRange(null, '2026-10-26'), null);
});

test('months put kWh next to the debits; the price uses complete months only', () => {
	const readings = [...days('2026-01-01', 31, 10_000), ...days('2026-02-01', 10, 10_000)];
	const months = energyMonths(readings, [
		{ date: '2025-12-09', amount: 61.5 },
		{ date: '2026-01-09', amount: 61.5 },
		{ date: '2026-02-09', amount: 61.5 }
	]);
	assert.deepEqual(months.map((m) => [m.month, m.kwh, m.complete, m.paid]), [['2026-01', 310, true, 61.5], ['2026-02', 100, false, 61.5]]);
	const t = periodTotals(months);
	assert.equal(t.kwh, 410);
	assert.equal(t.paid, 123);
	assert.equal(Math.round(t.perKwh! * 1000), Math.round((61.5 / 310) * 1000));
	const unpaid = energyMonths(days('2026-01-01', 59, 10_000), [{ date: '2026-02-09', amount: 61.5 }]);
	assert.equal(Math.round(periodTotals(unpaid).perKwh! * 1000), Math.round((61.5 / 280) * 1000));
});

test('the server keeps the newer windows when an older one is refused, and never shares an answer across tokens', async () => {
	const now = new Date();
	const recent = addDays(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`, -1);
	const calls: string[] = [];
	const real = globalThis.fetch;
	globalThis.fetch = (async (url: string | URL) => {
		const u = new URL(String(url));
		const start = u.searchParams.get('dateDebut')!;
		calls.push(start);
		if (start === recent || start === '2023-01-01') return new Response('{"message":"The Enedis API returned an error."}', { status: 404 });
		if (start < '2025-06-01') return new Response('{}', { status: 400 });
		return new Response(JSON.stringify({ grandeur: [{ unite: 'Wh', points: [{ d: start, v: '5000' }] }] }), { status: 200 });
	}) as typeof fetch;
	try {
		const a = token(['00000000000001']);
		const r = await dailyConsumption(a, '2024-10-26', '2026-10-26');
		assert.deepEqual(r.readings, [['2025-10-26', 5000]]);
		assert.deepEqual(calls, ['2025-10-26', '2024-10-26']);
		await dailyConsumption(a, '2024-10-26', '2026-10-26');
		assert.equal(calls.length, 2);
		await dailyConsumption(token(['00000000000001', '00000000000009']), '2024-10-26', '2026-10-26');
		assert.equal(calls.length, 4);
		await dailyConsumption(a, '2024-10-26', '2026-10-26', true);
		assert.equal(calls.length, 6);
		assert.deepEqual((await dailyConsumption(a, recent, addDays(recent, 1))).readings, []);
		await assert.rejects(dailyConsumption(a, '2023-01-01', '2023-01-02'), /HTTP 404/);
	} finally {
		globalThis.fetch = real;
	}
});

test('a fixed instalment is found despite the adjustment month', () => {
	const monthly = ['04', '05', '06', '07', '08', '09'].map((m) => ({ date: `2026-${m}-09`, amount: 61.5 }));
	assert.equal(detectInstalment([...monthly, { date: '2026-04-20', amount: 117.3 }], '2026-10-26'), 61.5);
	const following = monthly.map((d, i) => ({ ...d, amount: Math.round((42.13 + i * 9.13) * 100) / 100 }));
	assert.equal(detectInstalment(following, '2026-10-26'), null);
	assert.equal(detectInstalment(monthly.slice(0, 3), '2026-10-26'), null);
});

test('the yearly cost at the tariff tells what the instalments leave to pay', () => {
	const readings = days('2025-10-26', 365, 10_000);
	const a = yearlyAdjustment(readings, DEFAULT_TARIFF, 61.5)!;
	assert.equal(Math.round(a.kwhYear), 3650);
	const cost = 3650 * DEFAULT_TARIFF.kwh + 12 * DEFAULT_TARIFF.monthly;
	assert.equal(Math.round(a.costYear * 100), Math.round(cost * 100));
	assert.equal(Math.round(a.gap! * 100), Math.round((cost - 12 * 61.5) * 100));
	assert.equal(yearlyAdjustment(readings, DEFAULT_TARIFF, null)!.gap, null);
	assert.equal(Math.round(yearlyAdjustment(days('2026-08-01', 73, 10_000), DEFAULT_TARIFF, null)!.kwhYear), 3650);
	assert.equal(yearlyAdjustment(days('2026-10-01', 20, 10_000), DEFAULT_TARIFF, null), null);
});

test('a stored value is checked field by field', () => {
	assert.deepEqual(sanitizeLinky({ prm: '00000000000001', readings: [['2026-01-01', 5], ['bad', 1], ['2026-01-02', -1]], tariff: { kwh: 9, monthly: 1 } }), {
		prm: '00000000000001',
		readings: [['2026-01-01', 5]]
	});
	assert.equal(sanitizeLinky('x'), null);
	assert.deepEqual(sanitizeLinky({ readings: [], regulMonths: { gas: 6, elec: 13 } })?.regulMonths, { gas: 6 });
	assert.equal(sanitizeLinky({ readings: [], regulMonths: { gas: 1.5 } })?.regulMonths, undefined);
	assert.equal(sanitizeLinky({ readings: [], tempStyle: 'over' })?.tempStyle, 'over');
	assert.equal(sanitizeLinky({ readings: [], tempStyle: 'side' })?.tempStyle, undefined);
});

test('a supplier’s debits split by reference prefix; a parallel contract of the invoiced supplier is set aside', async () => {
	const { referencePrefix, defaultExcludedStreams, streamKey, debitLedger } = await import('../src/lib/linky');
	assert.equal(referencePrefix('PRLV SEPA EXEMPLE ENERGIE XYZ260000001'), 'XYZ');
	assert.equal(referencePrefix('PRLV SEPA EXEMPLE ENERGIE PRE001000123'), 'PRE');
	assert.equal(referencePrefix('PRLV SEPA EXEMPLE ENERGIE XYZ2600 00001'), 'XYZ');
	assert.equal(referencePrefix('CB BOULANGERIE 12/03'), '');
	const months = ['01', '02', '03', '04', '05', '06'];
	const debit = (prefix: string, m: string, merchant = 'EXEMPLE ENERGIE') => ({ merchant, prefix, date: `2026-${m}-09` });
	const monthly = [...months.map((m) => debit('XYZ', m)), ...months.map((m) => debit('PRE', m)), ...months.map((m) => debit('', m))];
	const invoices = [{ number: 'XYZ260000001', supplier: 'Exemple énergie' }];
	assert.deepEqual([...defaultExcludedStreams(monthly, invoices)], [streamKey('EXEMPLE ENERGIE', 'PRE')]);
	assert.deepEqual([...defaultExcludedStreams(monthly, [])], []);
	assert.deepEqual([...defaultExcludedStreams(monthly, [{ number: 'XYZ260000001', supplier: 'Autre fournisseur' }])], []);
	const yearly = [debit('XYZ', '06'), ...months.map((m) => debit('ECH', m))];
	assert.deepEqual([...defaultExcludedStreams(yearly, invoices)], []);
	const inv = { supplier: 'x', number: 'XYZ260000001', date: '2026-03-15', debitDate: '2026-03-29', total: 103.17, from: '2026-02-12', to: '2026-03-11', kwh: 512, kwhPrice: 0.1847, monthly: 17.03 };
	const named = debitLedger([{ date: '2026-05-02', amount: 103.17, label: 'PRLV SEPA EXEMPLE ENERGIE XYZ260000001' }], [inv], '2026-10-26');
	assert.deepEqual(named.map((r) => [r.status, r.invoice?.number]), [['ok', 'XYZ260000001']]);
	const longer = debitLedger([{ date: '2026-05-02', amount: 103.17, label: 'PRLV SEPA EXEMPLE ENERGIE XYZ2600000017' }], [inv], '2026-10-26');
	assert.deepEqual(longer.map((r) => r.status).sort(), ['missing-debit', 'no-invoice']);
});

test('debits of the invoiced supplier are found by name; the estimate stops before the next invoice date', async () => {
	const { supplierWord, isSupplierMerchant, nextInvoiceEstimate } = await import('../src/lib/linky');
	assert.equal(supplierWord('Exemple énergie'), 'exemple');
	assert.equal(supplierWord('Fournisseur'), '');
	assert.equal(isSupplierMerchant('EXEMPLE ENERGIE', ['Exemple énergie']), true);
	assert.equal(isSupplierMerchant('CONTRE EXEMPLES SAS', ['Exemple énergie']), false);
	assert.equal(isSupplierMerchant('EDF CLIENTS PARTICULIERS', ['EDF']), true);
	assert.equal(isSupplierMerchant('EXEMPLE ENERGIE', ['Fournisseur']), false);
	const readings: Reading[] = Array.from({ length: 40 }, (_, i) => {
		const d = new Date(Date.UTC(2026, 2, 12 + i));
		return [d.toISOString().slice(0, 10), 10_000];
	});
	const last = { supplier: 'x', number: 'XYZ260000001', date: '2026-03-15', total: 103.17, from: '2026-02-12', to: '2026-03-11', kwh: 512, kwhPrice: 0.1847, monthly: 17.03, nextInvoice: '2026-04-12' };
	const n = nextInvoiceEstimate(readings, last)!;
	assert.deepEqual([n.from, n.through, n.periodEnd, n.days, n.kwh, n.issued], ['2026-03-12', '2026-04-11', '2026-04-11', 31, 310, true]);
	const running = nextInvoiceEstimate(readings.slice(0, 20), last)!;
	assert.deepEqual([running.through, running.issued], ['2026-03-31', false]);
});

test('a supplier debit filed outside Énergie counts only as an energy direct debit', async () => {
	const { isFiledEnergyDebit, addMonths } = await import('../src/lib/linky');
	const tx = (label: string, sub?: string) => ({ remittance_information: [label], ...(sub ? { bank_subcategory: sub } : {}) });
	const prefixes = new Set(['XYZ']);
	assert.equal(isFiledEnergyDebit(tx('PRLV SEPA EXEMPLE ENERGIE ABC000123456', 'Energies / eau'), 'logement', new Set()), true);
	assert.equal(isFiledEnergyDebit(tx('PRLV SEPA EXEMPLE ENERGIE XYZ260000001', 'Entretien'), 'logement', prefixes), true);
	assert.equal(isFiledEnergyDebit(tx('PRLV SEPA EXEMPLE HOME SERVICES ABC000123456', 'Entretien'), 'logement', prefixes), false);
	assert.equal(isFiledEnergyDebit(tx('PAIEMENT CB 1209 VILLE EXEMPLE STATION CARTE 1234', 'Carburant'), 'voiture', prefixes), false);
	assert.equal(isFiledEnergyDebit(tx('PRLV SEPA EXEMPLE ENERGIE XYZ260000001', 'Energies / eau'), 'loisirs', prefixes), false);
	assert.deepEqual([addMonths('2026-01-31', 1), addMonths('2026-09-11', 1), addMonths('2026-11-30', 2)], ['2026-02-28', '2026-10-11', '2027-01-30']);
});

test('gas: the instalment, the paid total and one-off adjustments (a new instalment level is not one)', async () => {
	const { gasSummary } = await import('../src/lib/linky');
	const months = ['2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09'];
	const debits = months.map((m, i) => ({ date: `${m}-05`, amount: i < 3 ? 52.15 : 47.9 }));
	debits.push({ date: '2026-06-20', amount: 117.3 }, { date: '2026-07-22', amount: -38.26 });
	const g = gasSummary(debits, '2025-10', '2026-09');
	assert.equal(g.instalment, 47.9);
	assert.equal(g.count, 13);
	assert.equal(g.paid, Math.round((3 * 52.15 + 8 * 47.9 + 117.3 - 38.26) * 100) / 100);
	assert.deepEqual(g.adjustments.map((a) => [a.date, a.amount]), [['2026-07-22', -38.26], ['2026-06-20', 117.3]]);
	assert.deepEqual(gasSummary(debits.slice(0, 2), '2025-10', '2026-09').adjustments, []);
	const raised = [...debits, { date: '2026-10-06', amount: 52.15 }];
	assert.deepEqual(gasSummary(raised, '2025-10', '2026-10').adjustments.map((a) => a.date), ['2026-07-22', '2026-06-20']);
	assert.equal(gasSummary(debits, '2025-10', '2026-02').instalment, null);
});

test('the energy hook speaks after learned rules; a hand-counted stream stays electricity', async () => {
	const { setSubcategoryHook, subcategorize } = await import('../src/lib/subcategories');
	const tx = { transaction_amount: { amount: '47.90', currency: 'EUR' }, booking_date: '2026-09-05', value_date: '2026-09-05', remittance_information: ['PRLV SEPA GRDF ABC000123456'], credit_debit_indicator: 'DBIT' as const };
	setSubcategoryHook('test-late', () => 'electricite-gaz', 'afterRules');
	try {
		assert.equal(subcategorize(tx, {}, []), 'electricite-gaz');
		assert.equal(subcategorize(tx, {}, [{ keyword: 'GRDF', categoryId: 'energie', subId: 'gaz', createdAt: 0 }]), 'gaz');
	} finally {
		setSubcategoryHook('test-late', null);
	}
	assert.equal(subcategorize(tx, {}, []), 'gaz');
});

test('the bank « Logement / maison › Energies / eau » files under Énergie; gas suppliers go to Gaz', async () => {
	const { categorize } = await import('../src/lib/categories');
	const { subcategorize } = await import('../src/lib/subcategories');
	const tx = (label: string, cat?: string, sub?: string) => ({
		transaction_amount: { amount: '47.90', currency: 'EUR' },
		booking_date: '2026-09-05',
		value_date: '2026-09-05',
		remittance_information: [label],
		credit_debit_indicator: 'DBIT' as const,
		...(cat ? { bank_category: cat, bank_subcategory: sub } : {})
	});
	assert.equal(categorize(tx('PRLV SEPA EXEMPLE ENERGIE ABC000123456', 'Logement / maison', 'Energies / eau')), 'energie');
	assert.equal(subcategorize(tx('PRLV SEPA GRDF ABC000123456'), {}, []), 'gaz');
	assert.equal(subcategorize(tx('PRLV SEPA EDF CLIENTS PARTICULIERS'), {}, []), 'electricite-gaz');
});

test('gas against a year before: regular debits of finished months only', async () => {
	const { gasYearRatio, gasSummary } = await import('../src/lib/linky');
	const months = Array.from({ length: 24 }, (_, i) => {
		const d = new Date(Date.UTC(2024, 10 + i, 5));
		return d.toISOString().slice(0, 10);
	});
	const debits = months.map((date) => ({ date, amount: date < '2025-11' ? 47.9 : 52.15 }));
	debits.push({ date: '2025-06-20', amount: 117.3 });
	const oneOffs = gasSummary(debits, '2025-11', '2026-10').oneOffs;
	assert.equal(Math.round(gasYearRatio(debits, '2025-11', '2026-10', '2026-10-26', oneOffs)! * 1000), Math.round((52.15 / 47.9) * 1000));
	assert.equal(Math.round(gasYearRatio(debits, '2025-11', '2026-10', '2026-10-26')! * 1000), Math.round(((11 * 52.15) / (11 * 47.9 + 117.3)) * 1000));
	assert.equal(gasYearRatio(debits, '2024-11', '2025-10', '2026-10-26'), null);
	assert.equal(gasYearRatio(debits, '2026-10', '2026-10', '2026-10-26'), null);
});

test('every label variant of an invoiced supplier keys the same stream', async () => {
	const { streamMerchant, supplierWords, supplierWordIn } = await import('../src/lib/linky');
	const words = supplierWords(['Exemple énergie']);
	assert.equal(streamMerchant('EXEMPLE ENERGIE', words), 'EXEMPLE');
	assert.equal(streamMerchant('EXEMPLE ENERGIE BNK1', words), 'EXEMPLE');
	assert.equal(streamMerchant('EXEMPLE ENERGIE PRELEVEMENT EXEMPLE ENERGIE DECEM BRE', words), 'EXEMPLE');
	assert.equal(streamMerchant('AUTRE FOURNISSEUR', words), 'AUTRE FOURNISSEUR');
	assert.equal(supplierWordIn('CONTRE EXEMPLES', words), null);
});

test('one regular debit per month: a debit slipped to the first days counts for the month before', async () => {
	const { billingMonths, energyOneOffs } = await import('../src/lib/linky');
	const slipped = [
		{ date: '2026-08-28', amount: 61.5 },
		{ date: '2026-09-28', amount: 61.5 },
		{ date: '2026-11-02', amount: 61.5 },
		{ date: '2026-11-28', amount: 61.5 }
	];
	const slots = billingMonths(slipped, new Set());
	assert.deepEqual(slipped.map((d) => [slots.get(d)!.month, slots.get(d)!.moved]), [['2026-08', false], ['2026-09', false], ['2026-10', true], ['2026-11', false]]);
	const lastOne = slipped.slice(0, 3);
	assert.equal(billingMonths(lastOne, new Set()).get(lastOne[2]!)!.month, '2026-10');
	const early = ['2026-08-03', '2026-09-03', '2026-11-03', '2026-12-03'].map((date) => ({ date, amount: 48.35 }));
	assert.deepEqual([...billingMonths(early, new Set()).values()].map((s) => s.month), ['2026-08', '2026-09', '2026-11', '2026-12']);
	const twice = [{ date: '2026-09-03', amount: 48.35 }, { date: '2026-10-01', amount: 48.35 }, { date: '2026-10-03', amount: 48.35 }];
	assert.deepEqual([...billingMonths(twice, new Set()).values()].map((s) => s.month), ['2026-09', '2026-10', '2026-10']);
	const withRefund = [...slipped, { date: '2026-10-02', amount: -20 }];
	const refund = billingMonths(withRefund, energyOneOffs(withRefund)).get(withRefund[4]!)!;
	assert.deepEqual([refund.month, refund.oneOff, refund.moved], ['2026-10', true, false]);
});

test('an adjustment stays in its month as a one-off; months and gas totals use the billing month', async () => {
	const { billingMonths, energyOneOffs, gasSummary } = await import('../src/lib/linky');
	const debits = ['2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08'].map((m) => ({ date: `${m}-28`, amount: 48.35 }));
	debits.push({ date: '2026-10-01', amount: 48.35 }, { date: '2026-10-28', amount: 48.35 }, { date: '2026-09-02', amount: 117.3 });
	const oneOffs = energyOneOffs(debits);
	const slots = billingMonths(debits, oneOffs);
	assert.deepEqual([slots.get(debits[6]!)!.month, slots.get(debits[8]!)!.month, slots.get(debits[8]!)!.oneOff], ['2026-09', '2026-09', true]);
	const readings = days('2026-09-01', 61, 10_000);
	const months = energyMonths(readings, debits, slots);
	assert.deepEqual(months.map((m) => [m.month, m.paid, m.oneOff]), [['2026-09', Math.round((48.35 + 117.3) * 100) / 100, 117.3], ['2026-10', 48.35, 0]]);
	assert.deepEqual(energyMonths(readings, debits).map((m) => m.paid), [117.3, 96.7]);
	const g = gasSummary(debits, '2026-10', '2026-10', slots);
	assert.deepEqual([g.paid, g.count, g.adjustments.length], [48.35, 1, 0]);
	assert.deepEqual(gasSummary(debits, '2026-09', '2026-09', slots).adjustments.map((a) => a.amount), [117.3]);
});

test('a schedule moved to the start of the month is not read as slipped debits', async () => {
	const { billingMonths } = await import('../src/lib/linky');
	const debits = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07'].map((m) => ({ date: `${m}-28`, amount: 53.35 }));
	debits.push(...['2026-08', '2026-09', '2026-10'].map((m) => ({ date: `${m}-03`, amount: 53.35 })));
	const slots = billingMonths(debits, new Set());
	assert.deepEqual(debits.slice(-3).map((d) => [slots.get(d)!.month, slots.get(d)!.moved]), [['2026-08', false], ['2026-09', false], ['2026-10', false]]);
});

test('each stream keeps its own month: one contract does not fill the month of another', async () => {
	const { billingMonths } = await import('../src/lib/linky');
	const a = ['2026-07-28', '2026-08-28', '2026-10-02'].map((date) => ({ date, amount: 53.35, stream: 'A' }));
	const b = ['2026-07-28', '2026-08-28', '2026-09-28'].map((date) => ({ date, amount: 29.65, stream: 'B' }));
	const slots = billingMonths([...a, ...b], new Set());
	assert.deepEqual([slots.get(a[2]!)!.month, slots.get(a[2]!)!.moved], ['2026-09', true]);
});

test('adjustments stay one-offs when the instalment changed level since', async () => {
	const { energyOneOffs, gasSummary, billingMonths } = await import('../src/lib/linky');
	const debits = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((m) => ({ date: `${m}-05`, amount: 53.35 }));
	debits.push({ date: '2026-06-10', amount: 117.3 }, ...['2026-07', '2026-08', '2026-09'].map((m) => ({ date: `${m}-05`, amount: 68.20 })));
	const oneOffs = energyOneOffs(debits);
	assert.ok(oneOffs.has(debits[6]!));
	assert.deepEqual(gasSummary(debits, '2026-06', '2026-06', billingMonths(debits, oneOffs)).adjustments.map((d) => d.amount), [117.3]);
	assert.equal(energyOneOffs(debits, false).size, 0);
});

test('the daily history walks back a year at a time to three years, then stops', () => {
	const today = '2026-10-27';
	const readings = days('2024-10-28', 3, 9000);
	assert.equal(DAILY_HISTORY_DAYS, 1095);
	assert.deepEqual(dailyHistoryWindow({ readings }, today), ['2023-10-29', '2024-10-28']);
	assert.equal(dailyHistoryWindow({ readings: [] }, today), null);
	assert.equal(dailyHistoryWindow({ readings, historyDone: true }, today), null);
	assert.deepEqual(dailyHistoryWindow({ readings: days('2023-10-29', 2, 1) }, today), ['2023-10-28', '2023-10-29']);
	assert.equal(dailyHistoryWindow({ readings: days('2023-10-28', 2, 1) }, today), null);
	const young = days('2026-01-10', 3, 9000);
	assert.deepEqual(dailyHistoryWindow({ readings: young }, today), ['2025-01-10', '2026-01-10']);
	assert.deepEqual(dailyHistoryWindow({ readings: young, historyFrom: '2025-01-10' }, today), ['2024-01-11', '2025-01-10']);
	assert.deepEqual(dailyHistoryWindow({ readings: young, historyFrom: '2026-09-01' }, today), ['2025-01-10', '2026-01-10'], 'older readings than the walk (an import) win');
	assert.deepEqual(dailyHistoryWindow({ readings: young }, today, 46), ['2025-11-25', '2026-01-10'], 'a refused range is asked again shorter');
	assert.deepEqual(dailyHistoryStep('2025-01-10', '2026-01-10', days('2025-06-01', 2, 5)), { historyFrom: '2025-01-10' });
	assert.deepEqual(dailyHistoryStep('2025-01-10', '2026-01-10', []), { historyFrom: '2025-01-10', historyDone: true });
	assert.deepEqual(dailyHistoryStep('2025-01-10', '2026-01-10', days('2026-01-10', 2, 5)), { historyFrom: '2025-01-10', historyDone: true }, 'days outside the chunk do not count');
});

test('the walk back state survives storage for both meters', () => {
	const kept = sanitizeLinky({ prm: '00000000000001', readings: [], historyFrom: '2024-01-02', historyDone: true, gas: { readings: [], historyFrom: '2023-12-01', historyDone: true } });
	assert.equal(kept?.historyFrom, '2024-01-02');
	assert.equal(kept?.historyDone, true);
	assert.equal(kept?.gas?.historyFrom, '2023-12-01');
	assert.equal(kept?.gas?.historyDone, true);
	const dropped = sanitizeLinky({ prm: '', readings: [], historyFrom: '2024-13-40', historyDone: 'yes', gas: { readings: [], historyFrom: 7 } });
	assert.equal('historyFrom' in dropped!, false);
	assert.equal('historyDone' in dropped!, false);
	assert.equal('historyFrom' in dropped!.gas!, false);
});
