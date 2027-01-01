import { test } from 'node:test';
import assert from 'node:assert/strict';
import { giftCardOf } from '../src/lib/swileOrders';

test('a store gift card: code, PIN, expiry written in words, value', () => {
	const lines = ['E-carte cadeau ENSEIGNE Culture', '25 €', 'Expire le : 3 février 2028', 'Votre code', 'Code : 1234567890123456789', 'Code PIN : 4321'];
	assert.deepEqual(giftCardOf(lines), { code: '1234567890123456789', pin: '4321', expires: '2028-02-03', value: 25 });
});

test('a game wallet code: dashed code, numeric expiry, no PIN', () => {
	const lines = ['Plateforme', '20 euros', 'Expire le : 14/10/2027', 'Code : AB1CD-EF2GH-IJ3KL'];
	assert.deepEqual(giftCardOf(lines), { code: 'AB1CD-EF2GH-IJ3KL', expires: '2027-10-14', value: 20 });
});

test('an invoice has no code', () => {
	assert.equal(giftCardOf(['FACTURE ICO-123', 'Total payé €25,00', 'N° de commande X1']), null);
});

test('codes are grouped for reading, and the wallet puts the cards left first, soonest to expire first', async () => {
	const { groupCode, walletCards } = await import('../src/lib/swileOrders');
	assert.deepEqual(groupCode('1234567890'), ['1234', '5678', '90']);
	assert.deepEqual(groupCode('AB1CD-EF2GH'), ['AB1CD', 'EF2GH']);
	const order = (id: string, date: string) => ({ id, code: id, date, state: 'Delivered', total: 10, lines: [], paidWith: ['Culture'], documents: [`swile/${id}.pdf`] });
	const cards = { 'swile/a.pdf': { code: 'A1', expires: '2027-12-01' }, 'swile/b.pdf': { code: 'B1', expires: '2027-03-01' }, 'swile/c.pdf': { code: 'C1' }, 'swile/d.pdf': null };
	const wallet = walletCards([order('a', '2026-10-01'), order('b', '2026-10-02'), order('c', '2026-10-03'), order('d', '2026-10-04')], cards, ['c']);
	assert.deepEqual(wallet.map((w) => [w.order.id, w.used]), [['b', false], ['a', false], ['c', true]]);
});
