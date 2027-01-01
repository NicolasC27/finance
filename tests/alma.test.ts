import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addMonths, almaPlanned, almaPurchases, isAlmaDebit, isAlmaPlanned, plannedNotDeleted, readAlmaLabel } from '../src/lib/alma';
import { txKey } from '../src/lib/categories';
import type { Transaction } from '../src/lib/types';

const cb = (date: string, amount: number, label: string, account = 'cm-1'): Transaction => ({
	transaction_amount: { amount: amount.toFixed(2), currency: 'EUR' },
	booking_date: date,
	value_date: date,
	remittance_information: [label],
	credit_debit_indicator: 'DBIT',
	source: 'cm-csv',
	account
});

test('alma: shop and rank read in the card label', () => {
	assert.deepEqual(readAlmaLabel('PAIEMENT CB 2207 92200 NEUILLY ALMA MAISONA 3 SU CARTE 1234 UIR012600000000001'), { merchant: 'Maisona', rank: 3 });
	assert.deepEqual(readAlmaLabel('PAIEMENT CB 2712 NEUILLY-SUR-S ALMA DRAPSHOP 4 CARTE 3456 UIR0125'), { merchant: 'Drapshop', rank: 4 });
	assert.deepEqual(readAlmaLabel('PAIEMENT CB 2007 92200 NEUILLY ALMA VETISHOP - CARTE 2345'), { merchant: 'Vetishop', rank: null });
	assert.deepEqual(readAlmaLabel('PAIEMENT CB 0811 92200 NEUILLY ALMA BLANC DE LI CARTE 3456'), { merchant: 'Blanc De Li', rank: null });
	assert.deepEqual(readAlmaLabel('PAIEMENT CB 1110 176 AVENUE CH ALMA CARTE 1234 UIR0126'), { merchant: '', rank: null });
	assert.deepEqual(readAlmaLabel('Alma · Maisona'), { merchant: 'Maisona', rank: null });
	assert.equal(isAlmaDebit(cb('2026-01-01', 10, 'PRLV SEPA PALMARES')), false);
	assert.equal(isAlmaDebit({ ...cb('2026-02-26', 44.50, 'CARTE 3456 2302 ALMA BOUTIQUE'), credit_debit_indicator: 'CRDT' }), false);
});

test('alma: monthly debits of a shop make one purchase; a finished one is not active', () => {
	const txs = [cb('2026-05-25', 51.34, 'PAIEMENT CB 2205 92200 NEUILLY ALMA MAISONA 1 SU CARTE 1234'), cb('2026-06-23', 51.33, 'PAIEMENT CB 2206 92200 NEUILLY ALMA MAISONA 2 SU CARTE 1234'), cb('2026-07-23', 51.33, 'PAIEMENT CB 2207 92200 NEUILLY ALMA MAISONA 3 SU CARTE 1234')];
	const [p] = almaPurchases(txs, {}, '2026-11-06');
	assert.equal(p!.merchant, 'Maisona');
	assert.deepEqual(p!.paid.map((x) => x.n), [1, 2, 3]);
	assert.equal(p!.active, false);
});

test('alma: a running purchase asks its count once, then plans the instalments left', () => {
	const txs = [cb('2026-10-13', 240.50, 'PAIEMENT CB 1110 176 AVENUE CH ALMA CARTE 1234'), cb('2026-09-30', 12, 'CARREFOUR')];
	const asked = almaPurchases(txs, {}, '2026-11-06');
	assert.equal(asked.length, 1);
	assert.equal(asked[0]!.count, null);
	assert.equal(asked[0]!.active, true);
	assert.deepEqual(almaPlanned(asked, '2026-11-06'), []);
	const said = almaPurchases(txs, { [asked[0]!.id]: 4 }, '2026-11-06');
	assert.deepEqual(said[0]!.left.map((i) => [i.n, i.of, i.date, i.amount]), [
		[2, 4, '2026-11-13', 240.50],
		[3, 4, '2026-12-13', 240.50],
		[4, 4, '2027-01-13', 240.50]
	]);
	const planned = almaPlanned(said, '2026-11-06');
	assert.equal(planned.length, 3);
	assert.equal(planned[0]!.remittance_information[0], 'Alma · paiement en plusieurs fois');
	assert.equal(planned[0]!.account, 'cm-1');
	assert.ok(planned.every(isAlmaPlanned));
	assert.equal(almaPurchases(txs, { [asked[0]!.id]: 1 }, '2026-11-06')[0]!.active, false);
});

test('alma: the rank in the label places the debits; a counted planned instalment counts as paid', () => {
	const counted: Transaction = { ...cb('2026-11-13', 240.50, 'Alma · paiement en plusieurs fois'), source: 'manual', instalment: { n: 2, of: 4 } };
	const txs = [cb('2026-10-13', 240.50, 'PAIEMENT CB 1110 176 AVENUE CH ALMA CARTE 1234'), counted];
	const id = almaPurchases([txs[0]!], {}, '2026-11-06')[0]!.id;
	const [p] = almaPurchases(txs, { [id]: 4 }, '2026-11-20');
	assert.deepEqual(p!.paid.map((x) => x.n), [1, 2]);
	assert.deepEqual(p!.left.map((x) => x.n), [3, 4]);
	const mid = almaPurchases([cb('2025-12-29', 41.70, 'PAIEMENT CB 2712 NEUILLY-SUR-S ALMA DRAPSHOP 4 CARTE 3456')], {}, '2026-01-05')[0]!;
	assert.deepEqual(mid.paid.map((x) => x.n), [4]);
});

test('alma: same day of the month, shorter months', () => {
	assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
	assert.equal(addMonths('2026-10-13', 3), '2027-01-13');
});

test('alma: fees on the first instalment, rank written « 1 S »', () => {
	const txs = [cb('2023-08-30', 104.30, 'PAIEMENT CB 3008 NEUILLY ALMA VETISHOP - CARTE 2345'), cb('2023-09-29', 97.20, 'PAIEMENT CB 2909 NEUILLY ALMA VETISHOP - CARTE 2345'), cb('2023-10-30', 97.20, 'PAIEMENT CB 3010 NEUILLY ALMA VETISHOP - CARTE 2345')];
	const [p] = almaPurchases(txs, {}, '2023-11-05');
	assert.deepEqual(p!.paid.map((x) => x.amount), [104.30, 97.20, 97.20]);
	assert.deepEqual(readAlmaLabel('PAIEMENT CB 1206 NEUILLY ALMA ABC WEB 1 S CARTE 2345'), { merchant: 'Abc Web', rank: 1 });
});

test('a deleted planned instalment stays deleted', () => {
	const a = cb('2026-12-01', 30, 'Alma · A');
	const b = cb('2027-01-01', 30, 'Alma · A');
	assert.deepEqual(plannedNotDeleted([a, b], new Set([txKey({ ...a, source: 'manual' })])), [b]);
});
