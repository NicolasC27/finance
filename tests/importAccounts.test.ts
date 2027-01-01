import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignDupIndexes, separateAccounts, txKey } from '../src/lib/categories';
import type { Transaction } from '../src/lib/types';

const op = (account: string, source: Transaction['source'] = 'cm-xlsx'): Transaction => ({ transaction_amount: { amount: '9.99', currency: 'EUR' }, booking_date: '2026-10-05', value_date: '2026-10-05', remittance_information: ['PRLV ABONNEMENT'], credit_debit_indicator: 'DBIT', source, account });

test('same operation on two accounts of one export kind: both kept, the same file twice adds nothing', () => {
	const storedA = [op('cm-111')];
	const b = separateAccounts(assignDupIndexes([op('cm-222')]), storedA);
	assert.notEqual(txKey(b[0]!), txKey(storedA[0]!));
	const again = separateAccounts(assignDupIndexes([op('cm-222')]), [...storedA, ...b]);
	assert.equal(txKey(again[0]!), txKey(b[0]!));
	const aAgain = separateAccounts(assignDupIndexes([op('cm-111')]), [...storedA, ...b]);
	assert.equal(txKey(aAgain[0]!), txKey(storedA[0]!));
});

test('a CSV and an XLSX of the same account still meet as duplicates', () => {
	const stored = [op('cm-111', 'cm-xlsx')];
	const csv = separateAccounts([op('cm', 'cm-csv')], stored);
	assert.equal(txKey(csv[0]!), txKey(stored[0]!));
});

test('a one-account export finds the row a multi-account export stored under another rank', () => {
	const stored = assignDupIndexes([op('cm-111'), op('cm-222')]);
	const again = separateAccounts(assignDupIndexes([op('cm-222')]), stored);
	assert.equal(txKey(again[0]!), txKey(stored[1]!));
});
