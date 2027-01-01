import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isReceiptId, parseDrafts, parseItems, recurringExpenses, withReceipts } from '../src/lib/lucca';

const R1 = '0f3c2a1b-5d81-46a5-9e0e-1234567890ab';
const R2 = 'aa3c2a1b-5d81-46a5-9e0e-1234567890cd';

test('receipt ids: GUIDs only', () => {
	assert.equal(isReceiptId(R1), true);
	assert.equal(isReceiptId('../etc'), false);
	assert.equal(isReceiptId(12), false);
});

test('a Lucca line keeps its receipt ids, bad ones left out', () => {
	const items = parseItems({ data: { items: [{ id: 1, expenseClaimId: 9, purchasedOn: '2026-10-01T00:00:00', expenseNature: { name: 'Télétravail' }, processedAmounts: { netAmount: 20 }, expenseReceipts: [{ id: R1 }, { id: 'x' }] }] } })!;
	assert.deepEqual(items[0]!.receipts, [R1]);
});

test('PDF report lines get the receipts of the Lucca line of the same day and amount', () => {
	const line = (n: number, date: string, montant: number) => ({ id: `p-${n}`, n, date, nature: 'Logiciel', type: '', montant });
	const report = { numero: 'NDF-1', mois: '2026-10', total: 0, lignes: [line(1, '2026-10-04', 21.6), line(2, '2026-10-04', 21.6), line(3, '2026-10-09', 5)] };
	const items = [
		{ id: 1, claimId: 9, date: '2026-10-04', nature: 'Logiciel', amount: 21.6, receipts: [R1] },
		{ id: 2, claimId: 9, date: '2026-10-04', nature: 'Logiciel', amount: 21.6, receipts: [R2] }
	];
	const out = withReceipts(report, items);
	assert.deepEqual(out.lignes.map((l) => l.recus), [[R1], [R2], undefined]);
	assert.equal(withReceipts(report, []), report);
});

test('drafts waiting in Lucca, newest first; the recurring expense offers its receipt', () => {
	const drafts = parseDrafts({ data: { items: [
		{ id: 5, purchasedOn: '2026-10-02T00:00:00', expenseNature: { name: 'Télétravail' }, originalTransaction: { grossAmount: 20, currencyId: 'EUR' }, expenseReceipts: [{ id: R1 }] },
		{ id: 6, purchasedOn: null, createdAt: '2026-11-03T10:00:00', expenseNature: null, originalTransaction: { grossAmount: 0 } },
		{ id: 'bad' }
	] } })!;
	assert.deepEqual(drafts, [
		{ id: 6, date: '2026-11-03', receipts: [] },
		{ id: 5, date: '2026-10-02', receipts: [R1], nature: 'Télétravail', amount: 20, currency: 'EUR' }
	]);
	assert.equal(parseDrafts({}), null);
	const l = (m: string) => ({ id: m, n: 1, date: `${m}-01`, nature: 'Télétravail', type: '', montant: 20, recus: [m === '2026-10' ? R2 : R1] });
	assert.equal(recurringExpenses([{ numero: 'a', mois: '2026-09', total: 0, lignes: [l('2026-09')] }, { numero: 'b', mois: '2026-10', total: 0, lignes: [l('2026-10')] }])[0]!.receipt, R2);
});
