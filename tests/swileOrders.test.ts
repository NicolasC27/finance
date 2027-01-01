import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeOrders, orderDocumentName, orderOfSpend, parseOrdersPage, type SwileOrder } from '../src/lib/swileOrders';

const PAGE = {
	data: {
		activeCustomer: {
			orders: {
				totalItems: 3,
				items: [
					{ id: 'o-1', code: 'ABC123', state: 'Delivered', orderPlacedAt: '2026-10-26T18:02:00.000Z', totalWithTax: 4700, lines: [{ quantity: 1, unitPriceWithTax: 4700, productVariant: { name: 'Librairie Test', product: { name: 'Librairie Test' } } }], payments: [{ method: 'wallet', amount: 4700, state: 'Settled' }] },
					{ id: 'o-2', code: 'DEF456', state: 'Delivered', orderPlacedAt: '2026-10-14T09:00:00.000Z', totalWithTax: 2000, lines: [{ quantity: 2, unitPriceWithTax: 1000, productVariant: { name: 'Crédit 10 €', product: { name: 'Jeux Test' } } }], payments: [{ method: 'wallet', amount: 2000, state: 'Settled' }] },
					{ id: 'o-3', code: 'NOPAY', state: 'Cancelled', orderPlacedAt: '2026-10-10T09:00:00.000Z', totalWithTax: 900, lines: [], payments: [] }
				]
			}
		}
	}
};

test('orders: amounts in euros from cents, product and variant names, unpaid orders left out', () => {
	const page = parseOrdersPage(PAGE)!;
	assert.equal(page.total, 3);
	assert.deepEqual(
		page.orders.map((o) => [o.id, o.date, o.total, o.lines.map((l) => [l.quantity, l.unit, l.name]), o.paidWith]),
		[
			['o-1', '2026-10-26', 47, [[1, 47, 'Librairie Test']], ['Swile']],
			['o-2', '2026-10-14', 20, [[2, 10, 'Jeux Test · Crédit 10 €']], ['Swile']]
		]
	);
	assert.equal(parseOrdersPage({ data: { activeCustomer: null } }), null);
});

const order = (id: string, date: string, total: number, documents: string[] = []): SwileOrder => ({ id, code: id.toUpperCase(), date, state: 'Delivered', total, lines: [], paidWith: ['Swile'], documents });

test('a culture spend finds its order: same total, placed that day or the day before', () => {
	const orders = [order('a', '2026-10-26', 47), order('b', '2026-10-13', 20)];
	assert.equal(orderOfSpend(orders, '2026-10-26', 47)?.id, 'a');
	assert.equal(orderOfSpend(orders, '2026-10-14', 20)?.id, 'b');
	assert.equal(orderOfSpend(orders, '2026-10-16', 20), undefined);
	assert.equal(orderOfSpend(orders, '2026-10-26', 46.99), undefined);
});

test('orders read again keep the PDFs attached by hand; vault names by day and code', () => {
	const merged = mergeOrders([order('a', '2026-10-26', 47, ['swile/commandes/2026-10-26-A.pdf'])], [order('a', '2026-10-26', 47), order('c', '2026-11-04', 8)]);
	assert.deepEqual(merged.map((o) => [o.id, o.documents]), [['c', []], ['a', ['swile/commandes/2026-10-26-A.pdf']]]);
	assert.equal(orderDocumentName(order('x-1', '2026-11-04', 8), 0), 'swile/commandes/2026-11-04-X-1.pdf');
	assert.equal(orderDocumentName(order('x-1', '2026-11-04', 8), 1), 'swile/commandes/2026-11-04-X-1-2.pdf');
});
