import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bankCreditOf, careDayOf, deductiblesOf, euros, mergeWindow, monthNumber, paidInYear, parsePaymentDetail, parsePaymentRows, rowKeys, type AmeliPayment } from '../src/lib/ameli';
import { loadStore, pushList, pushPayment, pushRefusal, scriptTicket, useTicket, userScript } from '../server/ameli';

const ROW = (n: number, day: string, mois: string, label: string, amount: string, nature: string) => `<li class="rowitem remboursement" id="lignePaiement0${n}" onclick="ajaxCallRemoteChargerDetailPaiement ('TOKEN-${n}', '${nature}', '0', '${n}') ; " title="Détails"><div class="souspartie"><div class="col-date"><span class="jour">${day}</span><span class="mois">${mois}</span></div><div class="col-label">${label}</div><div class="col-download"><a class="downdetail" href="/PortailAS/PDFServletDetailPaiementPT.dopdf?idPaiement=TOKEN-${n}" onclick="stopPropagation(event);"></a></div><div class="col-montant "><span>${amount}&nbsp;&euro;</span><span class="unite_montant"></span></div><div class="col-transmission"></div></div><div class="r_clear_both"></div><div class="detail"></div></li>`;
const LIST = `<ul><li class="rowdate"><div class="col-date"><span class="mois">novembre 2026</span></div></li>${ROW(1, '03', 'nov.', 'Paiement à un tiers', '12,40', 'PAIEMENT_A_UN_TIERS')}${ROW(2, '03', 'nov.', 'Paiement à un tiers', '12,40', 'PAIEMENT_A_UN_TIERS')}<li class="rowdate"><div class="col-date"><span class="mois">décembre 2025</span></div></li>${ROW(3, '18', 'déc.', 'Remboursement à l&#039;assuré', '1 017,50', 'PAIEMENT_ASSURE')}</ul>`;

test('payment rows: month headers give the year; amounts, labels, detail and PDF read', () => {
	const rows = parsePaymentRows(LIST);
	assert.deepEqual(rows.map((r) => [r.date, r.label, r.amount, r.detail?.nature, r.pdfPath?.startsWith('/PortailAS/PDFServlet')]), [
		['2026-11-03', 'Paiement à un tiers', 12.4, 'PAIEMENT_A_UN_TIERS', true],
		['2026-11-03', 'Paiement à un tiers', 12.4, 'PAIEMENT_A_UN_TIERS', true],
		['2025-12-18', 'Remboursement à l\'assuré', 1017.5, 'PAIEMENT_ASSURE', true]
	]);
	assert.deepEqual(rowKeys(rows).slice(0, 2), ['2026-11-03|12.40|paiement-a-un-tiers', '2026-11-03|12.40|paiement-a-un-tiers|2']);
	assert.equal(monthNumber('févr.'), 2);
	assert.equal(monthNumber('juil'), 7);
	assert.equal(euros('-2,00 €'), -2);
});

const DETAIL = `<?xml version="1.0"?><list><detailpaiement><![CDATA[<div class="entete container"><h2>Paiement effectu&eacute; &agrave; PHARMACIE DES TESTS le 03/11/2026 pour un montant de 12,40 &euro;</h2></div><div class="container"><h3><em><span>CAMILLE</span></em> <span><em>28/10/2026</em></span></h3></div><div class="container"><table class="table"><caption>Tableau</caption><tbody><tr><th>Nature Date</th><th>Montant pay&eacute;</th><th>Base</th><th>Taux</th><th>Montant vers&eacute;</th></tr><tr><td><span class="naturePrestation">PHARMACIE</span><br/></td><td class="numerique ">10,00 &euro;</td><td class="numerique ">10,00 &euro;</td><td class="numerique "><span>65 %</span></td><td class="numerique "><span>6,50 &euro;</span></td></tr><tr><td class="ligneRetenu"><span class="naturePrestation">franchise &agrave; retenir (1)</span><br/></td><td class="numerique ligneRetenu"></td><td class="numerique ligneRetenu"></td><td class="numerique ligneRetenu"><span></span></td><td class="numerique ligneRetenu"><span>-1,00 &euro;</span></td></tr><tr><td><span class="naturePrestation">PARTICIPATION FORFAITAIRE</span><br/></td><td></td><td></td><td><span></span></td><td><span>-2,00 &euro;</span></td></tr></tbody></table></div>]]></detailpaiement></list>`;

test('payment detail: payee, care date, person, acts and deductibles', () => {
	const d = parsePaymentDetail(DETAIL);
	assert.equal(d.payee, 'PHARMACIE DES TESTS');
	assert.equal(d.careDate, '2026-10-28');
	assert.equal(d.beneficiary, 'CAMILLE');
	assert.deepEqual(d.acts, [
		{ nature: 'PHARMACIE', refunded: 6.5, paid: 10, base: 10, rate: 65 },
		{ nature: 'franchise à retenir (1)', refunded: -1 },
		{ nature: 'PARTICIPATION FORFAITAIRE', refunded: -2 }
	]);
	const p: AmeliPayment = { key: 'k', date: '2026-11-03', label: 'x', amount: 12.4, toInsured: false, ...d };
	assert.deepEqual(deductiblesOf([p], 2026), { year: 2026, franchises: 1, participations: 2 });
	assert.deepEqual(paidInYear([p, { ...p, key: 'k2', toInsured: true, amount: 5 }], 2026), { toInsured: 5, toOthers: 12.4, count: 2 });
});

test('a window replaces its days, keeps what was read, asks only for what is missing', () => {
	const old: AmeliPayment[] = [
		{ key: '2026-11-03|12.40|paiement-a-un-tiers', date: '2026-11-03', label: 'x', amount: 12.4, toInsured: false, acts: [{ nature: 'PHARMACIE', refunded: 6.5 }], detailRead: true, pdf: 'ameli/paiements/a.pdf' },
		{ key: 'gone', date: '2026-10-01', label: 'x', amount: 1, toInsured: true, acts: [] },
		{ key: 'older', date: '2024-01-02', label: 'x', amount: 1, toInsured: true, acts: [] }
	];
	const { payments, need } = mergeWindow(old, parsePaymentRows(LIST).slice(0, 2), '2026-05-05', '2026-11-04');
	assert.deepEqual(payments.map((p) => [p.key, p.acts.length]), [['2026-11-03|12.40|paiement-a-un-tiers', 1], ['2026-11-03|12.40|paiement-a-un-tiers|2', 0], ['older', 0]]);
	assert.equal(need.length, 1);
	assert.equal(need[0]!.key, '2026-11-03|12.40|paiement-a-un-tiers|2');
	assert.ok(need[0]!.detail!.startsWith('/PortailAS/paiements.do?actionEvt=chargerDetailPaiements&idPaiement=TOKEN-2'));
	assert.ok(need[0]!.pdf!.startsWith('/PortailAS/PDFServlet'));
});

test('the script pushes a window then a payment: stored in the vault with its detail and PDF', () => {
	const files = new Map<string, Uint8Array>();
	const v = { read: (n: string) => files.get(n) ?? null, write: (n: string, b: Uint8Array) => void files.set(n, b) };
	const { need } = pushList(v, { html: LIST, from: '2025-11-05', to: '2026-11-04' }, new Date('2026-11-04T10:00:00Z'));
	assert.equal(need.length, 3);
	pushPayment(v, { key: need[0]!.key, detail: DETAIL, pdf: Buffer.from('%PDF-1.4 test').toString('base64') });
	const stored = loadStore(v);
	assert.equal(stored.readAt, '2026-11-04T10:00:00.000Z');
	const p = stored.payments.find((x) => x.key === need[0]!.key)!;
	assert.equal(p.payee, 'PHARMACIE DES TESTS');
	assert.equal(p.detailRead, true);
	assert.equal(Buffer.from(files.get(p.pdf!)!).toString('latin1').slice(0, 4), '%PDF');
	assert.throws(() => pushPayment(v, { key: 'unknown' }), /inconnu/);
	assert.throws(() => pushList(v, { html: LIST, from: 'x', to: '2026-11-04' }), /attendue/);
	pushPayment(v, { key: need[1]!.key, pdf: Buffer.from('<html>').toString('base64') });
	assert.equal(loadStore(v).payments.find((x) => x.key === need[1]!.key)!.pdf, undefined);
});

test('bank credit of a payment to the insured: same amount, health insurance label, within 6 days', () => {
	const p: AmeliPayment = { key: 'k', date: '2026-11-03', label: 'Remboursement', amount: 25, toInsured: true, acts: [] };
	const txs = [
		{ booking_date: '2026-11-05', remittance_information: ['VIR CPAM DE PARIS'], v: 25 },
		{ booking_date: '2026-11-04', remittance_information: ['VIR AUTRE'], v: 25 }
	];
	assert.equal(bankCreditOf(p, txs, (t) => t.v)?.booking_date, '2026-11-05');
	assert.equal(bankCreditOf({ ...p, toInsured: false }, txs, (t) => t.v), null);
	assert.equal(bankCreditOf({ ...p, date: '2026-10-01' }, txs, (t) => t.v), null);
});

test('script: bound to the app and its token, runs on ameli only; install tickets work once', async () => {
	const js = userScript('http://localhost:5210', 'f'.repeat(48));
	assert.match(js, /@match\s+https:\/\/assure\.ameli\.fr\/\*/);
	assert.match(js, /@connect\s+localhost/);
	assert.ok(js.includes('"http://localhost:5210"') && js.includes('"' + 'f'.repeat(48) + '"'));
	const t = scriptTicket(1000);
	assert.equal(useTicket(t, 2000), true);
	assert.equal(useTicket(t, 2000), false);
	assert.equal(useTicket(scriptTicket(0), 10 * 60_000), false);
	const req = (headers: Record<string, string>, remoteAddress = '127.0.0.1') => ({ headers: { host: 'localhost:5210', ...headers }, socket: { remoteAddress } }) as never;
	assert.equal(await pushRefusal(req({ origin: 'https://evil.example' })), 'origine refusée');
	assert.equal(await pushRefusal(req({}, '192.168.1.9')), 'connexion non locale');
	assert.equal(await pushRefusal(req({ host: 'evil.example' })), 'hôte non local');
});

test('years: totals per year, oldest first, deductibles by care year', async () => {
	const { healthYears } = await import('../src/lib/ameli');
	const p = (key: string, date: string, amount: number, toInsured: boolean, refunded = 0): AmeliPayment => ({ key, date, label: 'x', amount, toInsured, acts: refunded ? [{ nature: 'franchise', refunded }] : [] });
	assert.deepEqual(healthYears([p('a', '2026-03-01', 10, true, -1), p('b', '2024-05-01', 5, false), p('c', '2026-04-01', 2.5, false)]), [
		{ year: 2024, toInsured: 0, toOthers: 5, deductibles: 0, count: 1 },
		{ year: 2026, toInsured: 10, toOthers: 2.5, deductibles: 1, count: 2 }
	]);
});

test('documents: announced, PDFs asked once, kept in the vault; bad keys and non-PDFs refused', async () => {
	const { pushDocs, pushDoc } = await import('../server/ameli');
	const { mergeDocs, monthOf } = await import('../src/lib/ameli');
	const files = new Map<string, Uint8Array>();
	const v = { read: (n: string) => files.get(n) ?? null, write: (n: string, b: Uint8Array) => void files.set(n, b) };
	const docs = [
		{ key: 'releve|2026-10|ReleveSoinsIJ|0', kind: 'releve', period: '2026-10', type: 'ReleveSoinsIJ' },
		{ key: 'attestation|2026-11-05', kind: 'attestation', period: '2026-11-05' }
	];
	assert.deepEqual(pushDocs(v, { docs }).need, ['releve|2026-10|ReleveSoinsIJ|0', 'attestation|2026-11-05']);
	pushDoc(v, { key: 'attestation|2026-11-05', pdf: Buffer.from('%PDF-1.7 x').toString('base64') });
	assert.deepEqual(pushDocs(v, { docs }).need, ['releve|2026-10|ReleveSoinsIJ|0']);
	const stored = loadStore(v).documents!;
	assert.deepEqual(stored.map((d) => [d.key, !!d.pdf]), [['attestation|2026-11-05', true], ['releve|2026-10|ReleveSoinsIJ|0', false]]);
	assert.throws(() => pushDocs(v, { docs: [{ key: '../x', kind: 'releve', period: '2026-10' }] }), /attendus/);
	assert.throws(() => pushDocs(v, { docs: [{ key: 'releve|2026-09|R|0', kind: 'releve', period: '2026-10' }] }), /attendus/);
	assert.throws(() => pushDoc(v, { key: 'releve|2026-10|ReleveSoinsIJ|0', pdf: Buffer.from('<html>').toString('base64') }), /pas un PDF/);
	assert.throws(() => pushDoc(v, { key: 'releve|2026-01|ReleveSoinsIJ|0', pdf: 'JVBERi0x' }), /inconnu/);
	assert.equal(mergeDocs([], []).documents.length, 0);
	assert.equal(monthOf('202610'), '2026-10');
	assert.equal(monthOf('202613'), null);
});

test('report line: the month and the year up to it', async () => {
	const { healthMonth } = await import('../src/lib/ameli');
	const p = (key: string, date: string, amount: number, toInsured: boolean, kept = 0): AmeliPayment => ({ key, date, label: 'x', amount, toInsured, acts: kept ? [{ nature: 'franchise', refunded: -kept }] : [] });
	const list = [p('a', '2026-03-02', 10, true, 1), p('b', '2026-05-10', 20, false), p('c', '2026-05-20', 5, true, 2), p('d', '2026-06-01', 7, true), p('e', '2025-05-01', 99, true)];
	assert.deepEqual(healthMonth(list, '2026-05-01', '2026-05-31'), { paid: 25, toInsured: 5, deductibles: 2, yearPaid: 35, yearDeductibles: 3 });
	assert.equal(healthMonth(list, '2026-04-01', '2026-04-30'), null);
	assert.deepEqual(healthMonth(list, '2026-04-28', '2026-05-15'), { paid: 20, toInsured: 0, deductibles: 0, yearPaid: 30, yearDeductibles: 1 });
});

test('the care date is the latest of the heading (a birth date comes first)', () => {
	const d = parsePaymentDetail('<h2>Paiement effectu&eacute; le 03/11/2026</h2><h3><em><span>CAMILLE</span> n&eacute;e le 23/11/1996</em> soins du 28/10/2026</h3>');
	assert.equal(d.careDate, '2026-10-28');
});

test('a care date years before the payment is not a care date', () => {
	assert.equal(careDayOf({ date: '2026-11-03', careDate: '1996-11-23' }), undefined);
	assert.equal(careDayOf({ date: '2026-11-03', careDate: '2026-10-28' }), '2026-10-28');
});

test('deductibles fall back on the payment year when the care date is unusable', () => {
	const p = { key: 'k', date: '2026-11-03', label: 'x', amount: 1, toInsured: false, careDate: '1996-11-23', acts: [{ nature: 'franchise', refunded: -1 }] };
	assert.equal(deductiblesOf([p], 2026).franchises, 1);
});
