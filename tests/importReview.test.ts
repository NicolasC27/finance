import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Transaction } from '../src/lib/types';
import { txKey } from '../src/lib/categories';
import { initiallyRefused, reviewLines } from '../src/lib/importReview';

const tx = (label: string, amount: number, date: string, account = 'cc'): Transaction => ({
	transaction_amount: { amount: Math.abs(amount).toFixed(2), currency: 'EUR' },
	booking_date: date,
	value_date: date,
	remittance_information: [label],
	credit_debit_indicator: amount >= 0 ? 'CRDT' : 'DBIT',
	account
});

test('review lines flag lookalikes, new merchants, unusual amounts and uncategorised lines', () => {
	const existing = [
		tx('CB BOULANGERIE DU PARC 0110', -21.9, '2026-09-01'),
		tx('CB BOULANGERIE DU PARC 0810', -21.9, '2026-09-08'),
		tx('CB BOULANGERIE DU PARC 1510', -21.9, '2026-09-15'),
		tx('PRLV SEPA ASSURANCE HABITAT', -47.35, '2026-10-02'),
		tx('CB CAFE DE LA GARE 0410', -4.65, '2026-10-04')
	];
	const fresh = [
		tx('PRLV ASSURANCE HABITAT CONTRAT 12', -47.35, '2026-10-04'),
		tx('CB CAFE LE KIOSQUE 0510', -4.65, '2026-10-05'),
		tx('CB BOULANGERIE DU PARC 2010', -96.4, '2026-10-20'),
		tx('CB LIBRAIRIE DES QUAIS 2110', -21.9, '2026-10-21'),
		tx('PRLV ASSURANCE HABITAT LIVRET', -47.35, '2026-10-03', 'livret')
	];
	const lines = reviewLines(fresh, existing, txKey, (t) => t.remittance_information[0]!.includes('LIBRAIRIE'));
	assert.deepEqual(lines[0]!.flags, ['duplicate', 'new-merchant']);
	assert.equal(lines[0]!.twin?.booking_date, '2026-10-02');
	assert.ok(lines[1]!.flags.includes('duplicate'));
	assert.deepEqual(lines[2]!.flags, ['unusual']);
	assert.equal(lines[2]!.usual, 21.9);
	assert.deepEqual(lines[3]!.flags, ['new-merchant', 'uncategorized']);
	assert.ok(lines[4]!.flags.includes('duplicate'), 'another account can be the same file read under another name');
	assert.deepEqual([...initiallyRefused(lines)], [lines[0]!.key]);
	const twice = reviewLines([tx('CB CAFE LE KIOSQUE 0510', -4.65, '2026-10-05'), tx('CB CAFE LE KIOSQUE 0510', -4.65, '2026-10-05')], [], (t) => t.remittance_information[0]! + t.value_date, () => false);
	assert.ok(twice.every((l) => l.flags.includes('in-file')));
	const repeat = reviewLines([tx('CB CAFE DE LA GARE 0410', -4.65, '2026-10-06')], existing, txKey, () => false);
	assert.ok(!repeat[0]!.flags.includes('duplicate'), 'the same label again is a repeat purchase, not a duplicate');
	const quick = { ...tx('Courses marché', -47.35, '2026-10-20'), source: 'manual' as const };
	const bank = reviewLines([tx('CB MARCHE COUVERT 2010', -47.35, '2026-10-21')], [quick], txKey, () => false);
	assert.ok(!bank[0]!.flags.includes('duplicate'), 'a quick entry is replaced, not a duplicate');
});
