import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claimMonth, isLuccaReport, luccaReport, mergeLuccaReports, parseClaims, parseItems } from '../src/lib/lucca';
import { formToken, isValidLogin } from '../server/lucca';
import type { ExpenseReport } from '../src/lib/portage';

const CLAIMS = {
	header: {},
	data: {
		items: [
			{ id: 900, name: 'Octobre 2026', amount: 150.5, declaredOn: '2026-10-28T19:13:59.663', paymentReceivedOn: null, status: { code: 'Created', name: 'Créée' } },
			{ id: 800, name: 'Septembre 2026', amount: 99.9, declaredOn: '2026-09-29T10:16:08.003', paymentReceivedOn: '2026-11-01T00:00:00', status: { code: 'Paid', name: 'Payée' } },
			{ id: 'bad', name: 'x' }
		]
	}
};

const ITEMS = {
	data: {
		items: [
			{ id: 3, expenseClaimId: 900, purchasedOn: '2026-10-14T00:00:00', comment: 'IA', merchant: '', expenseNature: { id: 39, name: 'Logiciel' }, processedAmounts: { reimbursedAmount: 30.89, netAmount: 30.89, currencyId: 'EUR' }, originalTransaction: { grossAmount: 26, currencyId: 'GBP' } },
			{ id: 1, expenseClaimId: 900, purchasedOn: '2026-10-01T00:00:00', comment: null, merchant: '', expenseNature: { id: 48, name: 'Télétravail' }, processedAmounts: { reimbursedAmount: 120.60, netAmount: 120.60, currencyId: 'EUR' }, originalTransaction: { grossAmount: 120.60, currencyId: 'EUR' } },
			{ id: 7, expenseClaimId: 800, purchasedOn: '2026-09-03T00:00:00', comment: 'Outil', merchant: '', expenseNature: { id: 37, name: 'Logiciel' }, processedAmounts: { netAmount: 99.9 }, originalTransaction: {} }
		]
	}
};

test('claims and lines read from Lucca; unexpected answers give null', () => {
	const claims = parseClaims(CLAIMS)!;
	assert.deepEqual(claims.map((c) => [c.id, c.name, c.amount, c.declaredOn, c.paidOn, c.status.name]), [
		[900, 'Octobre 2026', 150.5, '2026-10-28', undefined, 'Créée'],
		[800, 'Septembre 2026', 99.9, '2026-09-29', '2026-11-01', 'Payée']
	]);
	const items = parseItems(ITEMS)!;
	assert.deepEqual(items[0], { id: 3, claimId: 900, date: '2026-10-14', nature: 'Logiciel', amount: 30.89, comment: 'IA', original: { amount: 26, currency: 'GBP' } });
	assert.equal(items[1]!.comment, undefined);
	assert.equal(items[2]!.amount, 99.9);
	assert.equal(parseClaims({ data: [] }), null);
	assert.equal(parseItems(null), null);
});

test('month of a claim: its name, else the month of most of its lines', () => {
	const c = parseClaims(CLAIMS)![0]!;
	assert.equal(claimMonth(c, []), '2026-10');
	assert.equal(claimMonth({ ...c, name: 'Février 2027' }, []), '2027-02');
	assert.equal(claimMonth({ ...c, name: 'Déplacement client' }, parseItems(ITEMS)!.filter((i) => i.claimId === 900)), '2026-10');
	assert.equal(claimMonth({ ...c, name: 'Divers' }, []), null);
});

test('a claim becomes a provisional expense report, lines in date order, foreign amounts kept', () => {
	const r = luccaReport(parseClaims(CLAIMS)![0]!, parseItems(ITEMS)!)!;
	assert.equal(r.numero, 'lucca:900');
	assert.ok(isLuccaReport(r));
	assert.equal(r.etat, 'Lucca · Créée');
	assert.deepEqual(r.lignes.map((l) => [l.id, l.date, l.nature, l.montant, l.devise?.code]), [
		['lucca:900-1', '2026-10-01', 'Télétravail', 120.60, undefined],
		['lucca:900-2', '2026-10-14', 'Logiciel', 30.89, 'GBP']
	]);
});

const pdf = (mois: string): ExpenseReport => ({ numero: `NDF-${mois}`, mois, total: 10, lignes: [] });

test('merge: a month with its PDF keeps the PDF, the others get the Lucca claim, an older read is replaced', () => {
	const claims = parseClaims(CLAIMS)!;
	const items = parseItems(ITEMS)!;
	const old = { ...luccaReport(claims[0]!, items)!, numero: 'lucca:1', mois: '2026-08' };
	const merged = mergeLuccaReports([pdf('2026-09'), old], claims, items);
	assert.deepEqual(merged.map((n) => n.numero), ['NDF-2026-09', 'lucca:900']);
});

test('two claims of one month make one report', () => {
	const claims = [...parseClaims(CLAIMS)!, { id: 901, name: 'Octobre 2026', amount: 20, declaredOn: '2026-10-30', status: { code: 'Created', name: 'Créée' } }];
	const items = [...parseItems(ITEMS)!, { id: 9, claimId: 901, date: '2026-10-20', nature: 'Repas', amount: 20 }];
	const oct = mergeLuccaReports([], claims, items).find((n) => n.mois === '2026-10')!;
	assert.equal(oct.numero, 'lucca:900+901');
	assert.equal(oct.total, 170.5);
	assert.deepEqual(oct.lignes.map((l) => [l.id, l.date]), [['lucca:900+901-1', '2026-10-01'], ['lucca:900+901-2', '2026-10-14'], ['lucca:900+901-3', '2026-10-20']]);
});

test('login form: the anti-forgery field is read, the login is checked before it is sent', () => {
	assert.equal(formToken('<input name="__RequestVerificationToken" type="hidden" value="abc-123" />'), 'abc-123');
	assert.equal(formToken('<input type="hidden" value="xyz" name="__RequestVerificationToken">'), 'xyz');
	assert.equal(formToken('<form></form>'), null);
	assert.equal(isValidLogin({ email: 'a@b.fr', password: 'x' }), true);
	assert.equal(isValidLogin({ email: 'nope', password: 'x' }), false);
	assert.equal(isValidLogin({ email: 'a@b.fr', password: '' }), false);
});
