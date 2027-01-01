import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftBody, isValidDraft, natureNamed, parseNatures, recurringExpenses, type LuccaDraft } from '../src/lib/lucca';
import { draftWith } from '../server/lucca';

const item = { id: 77, ownerId: 5, merchant: '', comment: null, paymentMethodId: 0, billable: false, quantity: 1, axisSections: [{ id: 4, name: 'Axe', axisId: 3, code: '', active: true, axis: { position: 3 } }], customFields: {}, expenseReceipts: [{ id: 'r-1' }] };
const eur: LuccaDraft = { natureId: 39, date: '2026-10-14', amount: 12.5, currency: 'EUR', merchant: 'Shop', comment: 'Outil' };

test('natures: one per name, the lowest id kept, sorted', () => {
	assert.deepEqual(parseNatures({ data: { items: [{ id: 39, name: 'Logiciel' }, { id: 37, name: 'Logiciel' }, { id: 48, name: 'Télétravail' }, { id: 'x' }] } }), [
		{ id: 37, name: 'Logiciel' },
		{ id: 48, name: 'Télétravail' }
	]);
	assert.equal(parseNatures({}), null);
});

test('a draft is checked before it is sent', () => {
	assert.equal(isValidDraft(eur), true);
	assert.equal(isValidDraft({ ...eur, date: '14/10/2026' }), false);
	assert.equal(isValidDraft({ ...eur, amount: -1 }), false);
	assert.equal(isValidDraft({ ...eur, currency: 'euro' }), false);
});

test('the PUT body keeps what Lucca set and puts the typed details; a foreign amount is converted at its rate', () => {
	const b = draftBody(item, eur, 1);
	assert.equal(b.expenseNatureId, 39);
	assert.equal(b.purchasedOn, '2026-10-14');
	assert.equal(b.comment, 'Outil');
	assert.deepEqual(b.axisSections, item.axisSections);
	assert.deepEqual(b.expenseReceipts, [{ id: 'r-1' }]);
	assert.deepEqual(b.processedAmounts, { grossAmount: 12.5, currencyId: 'EUR', exchangeRate: 1, netAmount: 12.5, vatBases: [] });
	const usd = draftBody(item, { ...eur, amount: 20, currency: 'USD' }, 0.9);
	assert.deepEqual(usd.originalTransaction, { currencyId: 'USD', grossAmount: 20, isExpenseAbroad: false });
	assert.deepEqual(usd.processedAmounts, { grossAmount: 18, currencyId: 'EUR', exchangeRate: 0.9, netAmount: 18, vatBases: [] });
});

test('the draft is made like the web app: upload, inbox, wait for the reading, read back, then the details', async () => {
	const calls: string[] = [];
	let put: unknown = null;
	let polls = 0;
	const real = globalThis.fetch;
	globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
		const path = new URL(url).pathname;
		calls.push(`${init.method ?? 'GET'} ${path}`);
		const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } });
		if (path === '/api/v3/users/me') return json({ data: { id: 5 } });
		if (path === '/lucca-files/api/uploads') return json({ id: 'up-1' });
		if (path.endsWith('/inbox/receipts')) {
			assert.deepEqual(JSON.parse(String(init.body)), { uploadId: 'up-1', ownerId: 5, sourceId: 'Ocr' });
			return json({ tempItemId: 77 });
		}
		if (path.includes('/processing-state/')) return json({ processingState: polls++ < 1 ? 'Ocr' : 'None' });
		if (path === '/api/v3/expenseTempItems/77' && (init.method ?? 'GET') === 'GET') return json({ data: item });
		if (path === '/api/v3/expenseTempItems/77') {
			put = JSON.parse(String(init.body));
			return json({ data: {} });
		}
		return new Response('', { status: 404 });
	}) as typeof fetch;
	try {
		const r = await draftWith({ session: 'x' }, eur, { bytes: new Uint8Array([37, 80, 68, 70]), name: 'r.pdf', type: 'application/pdf' }, async () => undefined);
		assert.deepEqual(r, { id: 77 });
	} finally {
		globalThis.fetch = real;
	}
	assert.deepEqual(calls, ['GET /api/v3/users/me', 'POST /lucca-files/api/uploads', 'POST /cleemy-expenses/6/services/inbox/receipts', 'GET /cleemy-expenses/6/services/temp-items/processing-state/77', 'GET /cleemy-expenses/6/services/temp-items/processing-state/77', 'GET /api/v3/expenseTempItems/77', 'PUT /api/v3/expenseTempItems/77']);
	assert.equal((put as { expenseNatureId: number }).expenseNatureId, 39);
});

test('the nature offered: same merchant first, else the most used, allowances left out', async () => {
	const { suggestNature } = await import('../src/lib/lucca');
	const natures = [{ id: 37, name: 'Logiciel' }, { id: 48, name: 'Télétravail' }, { id: 12, name: 'Fournitures' }];
	const past = [
		{ merchant: 'Shop A', nature: 'Fournitures' },
		{ merchant: 'Tool B', nature: 'Logiciel' },
		{ merchant: 'Tool C', nature: 'Logiciel' },
		{ nature: 'Télétravail', allowance: true },
		{ nature: 'Télétravail', allowance: true },
		{ nature: 'Télétravail', allowance: true }
	];
	assert.equal(suggestNature('Shop A', past, natures)?.id, 12);
	assert.equal(suggestNature('New one', past, natures)?.id, 37);
	assert.equal(suggestNature('x', [], natures), null);
});

test('recurring expenses: natures of at least two of the last three months, latest amount first', () => {
	const line = (n: number, date: string, nature: string, montant: number, commentaire?: string) => ({ id: `x-${n}`, n, date, nature, type: '', montant, ...(commentaire ? { commentaire } : {}) });
	const reports = [
		{ numero: 'a', mois: '2026-07', total: 0, lignes: [line(1, '2026-07-01', 'Forfait mobile', 20)] },
		{ numero: 'b', mois: '2026-08', total: 0, lignes: [line(1, '2026-08-01', 'Télétravail', 50), line(2, '2026-08-12', 'Logiciel', 9)] },
		{ numero: 'c', mois: '2026-09', total: 0, lignes: [line(1, '2026-09-01', 'Télétravail', 55, 'TT septembre'), line(2, '2026-09-20', 'Repas', 12)] },
		{ numero: 'd', mois: '2026-10', total: 0, lignes: [line(1, '2026-10-03', 'logiciel', 9.5), line(2, '2026-10-04', 'Forfait mobile', 20)] }
	];
	assert.deepEqual(recurringExpenses(reports), [
		{ nature: 'logiciel', amount: 9.5, month: '2026-10' },
		{ nature: 'Télétravail', amount: 55, comment: 'TT septembre', month: '2026-09' }
	]);
	assert.deepEqual(recurringExpenses([]), []);
	assert.equal(natureNamed([{ id: 48, name: 'Télétravail' }], ' télétravail')?.id, 48);
});
