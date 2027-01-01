import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { bankAccountId, mapBankTransactions, maskIban, syncSince, type BankFetch } from '../src/lib/bankApi';
import { bankJwt, isValidApp } from '../server/bank';
import { isStatementSource, skipKnownMovements } from '../src/lib/duplicateGuard';
import type { Transaction } from '../src/lib/types';

const fetchOf = (transactions: BankFetch['transactions']): BankFetch => ({ aspsp: 'Crédit Mutuel', accounts: [{ uid: 'u1', iban: 'FR76 1027 8060 0000 0123 4567 812', name: 'Compte courant', currency: 'EUR' }], transactions });

test('account id: a Crédit Mutuel IBAN gives the cm-<11 digits> id of the CSV / XLSX imports', () => {
	assert.equal(bankAccountId({ uid: 'u1', iban: 'FR76 1027 8060 0000 0123 4567 812' }), 'cm-00012345678');
	assert.equal(bankAccountId({ uid: 'u1', iban: 'FR7612345000010001234567890' }, 'Crédit Mutuel de Bretagne'), 'cm-00012345678');
	assert.equal(bankAccountId({ uid: 'u1', iban: 'FR7640618000010001234567890' }, 'Boursorama Banque'), 'boursorama-00012345678');
	assert.equal(bankAccountId({ uid: 'u1', iban: 'FR7630004000010001234567890' }, 'BNP Paribas'), 'bnp-00012345678');
	assert.equal(bankAccountId({ uid: 'abcdef0123456789', iban: null }), 'bank-f0123456789');
	assert.equal(bankAccountId({ uid: 'u', iban: 'FR7612548029980000000150086' }, 'Crédit Agricole'), 'credit-00000001500');
	assert.equal(maskIban('FR76 1027 8060 0000 0123 4567 812'), 'FR76 •••• 7812');
});

test('booked operations become app transactions; pending and empty rows are left out', () => {
	const { txs, ignored } = mapBankTransactions(
		fetchOf([
			{ account_uid: 'u1', transaction_amount: { amount: '12.5', currency: 'EUR' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: '2026-11-03', value_date: '2026-11-02', remittance_information: ['CARTE 02/11  CARREFOUR  '] },
			{ account_uid: 'u1', transaction_amount: { amount: '2500', currency: 'EUR' }, credit_debit_indicator: 'CRDT', status: 'BOOK', booking_date: '2026-11-01', remittance_information: [], debtor: { name: 'PORTAGE SAS' }, balance_after_transaction: { amount: '3100.2' } },
			{ account_uid: 'u1', transaction_amount: { amount: '9.99' }, credit_debit_indicator: 'DBIT', status: 'PDNG', booking_date: '2026-11-04' },
			{ account_uid: 'u1', transaction_amount: { amount: '0' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: '2026-11-04' }
		])
	);
	assert.equal(ignored, 2);
	assert.deepEqual(txs[0], { transaction_amount: { amount: '12.50', currency: 'EUR' }, booking_date: '2026-11-03', value_date: '2026-11-02', remittance_information: ['CARTE 02/11 CARREFOUR'], credit_debit_indicator: 'DBIT', source: 'bank-api', account: 'cm-00012345678' });
	assert.deepEqual(txs[1]!.remittance_information, ['PORTAGE SAS']);
	assert.equal(txs[1]!.value_date, '2026-11-01');
	assert.equal(txs[1]!.balance_after, 3100.2);
});

test('the bank connection is guarded against the CSV already imported (same day, same amount, other label)', () => {
	const csv: Transaction = { transaction_amount: { amount: '12.50', currency: 'EUR' }, booking_date: '2026-11-03', value_date: '2026-11-02', remittance_information: ['PAIEMENT CB 0211 CARREFOUR'], credit_debit_indicator: 'DBIT', source: 'cm-csv', account: 'cm' };
	const { txs } = mapBankTransactions(fetchOf([{ account_uid: 'u1', transaction_amount: { amount: '12.5' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: '2026-11-03', remittance_information: ['CARTE 02/11 CARREFOUR'] }, { account_uid: 'u1', transaction_amount: { amount: '4' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: '2026-11-03', remittance_information: ['BOULANGERIE'] }]));
	assert.ok(isStatementSource(txs[0]!));
	const guarded = skipKnownMovements([csv], txs);
	assert.equal(guarded.skipped, 1);
	assert.deepEqual(guarded.kept.map((t) => t.remittance_information[0]), ['BOULANGERIE']);
});

test('sync window: a week before the last sync, a year back the first time', () => {
	assert.equal(syncSince('2026-11-05', '2026-11-05'), '2026-10-29');
	assert.equal(syncSince(null, '2026-11-05'), '2025-11-05');
});

test('JWT for Enable Banking: RS256, kid = application id, verified with the public key', () => {
	const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
	const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
	const app = { appId: '0e5f3c2a-1b2c-4d5e-8f90-123456789abc', privateKey: pem };
	assert.ok(isValidApp(app));
	assert.equal(isValidApp({ ...app, appId: 'nope' }), false);
	assert.equal(isValidApp({ ...app, privateKey: 'not a key' }), false);
	const jwt = bankJwt(app, Date.UTC(2026, 10, 5));
	const [h, b, s] = jwt.split('.');
	assert.deepEqual(JSON.parse(Buffer.from(h!, 'base64url').toString()), { typ: 'JWT', alg: 'RS256', kid: app.appId });
	const claims = JSON.parse(Buffer.from(b!, 'base64url').toString());
	assert.equal(claims.iss, 'enablebanking.com');
	assert.equal(claims.aud, 'api.enablebanking.com');
	assert.equal(claims.exp - claims.iat, 3600);
	assert.ok(createVerify('RSA-SHA256').update(`${h}.${b}`).verify(publicKey, Buffer.from(s!, 'base64url')));
});

test('sign-in state: sealed by the key, survives a server restart, refused when old, forged or from another key', async () => {
	const { makeState, readState } = await import('../server/bank');
	const key = (n: number) => generateKeyPairSync('rsa', { modulusLength: 1024 + n * 0 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
	const app = { appId: '0e5f3c2a-1b2c-4d5e-8f90-123456789abc', privateKey: key(0) };
	const t = Date.UTC(2026, 10, 5, 15);
	const state = makeState(app, 'Crédit Mutuel', t);
	assert.equal(readState(app, state, t + 10 * 60_000), 'Crédit Mutuel');
	assert.equal(readState(app, state, t + 31 * 60_000), null);
	assert.equal(readState({ ...app, privateKey: key(1) }, state, t), null);
	const parts = state.split('.');
	parts[1] = Buffer.from('BNP Paribas').toString('base64url');
	assert.equal(readState(app, parts.join('.'), t), null);
});

test('two banks in one read: each account keeps its own bank for its id', () => {
	const { txs } = mapBankTransactions({
		aspsp: 'Crédit Mutuel + Boursorama Banque',
		accounts: [
			{ uid: 'cm', iban: 'FR7610278060000001234567812', name: null, currency: 'EUR', aspsp: 'Crédit Mutuel' },
			{ uid: 'bb', iban: 'FR7640618000010009876543210', name: null, currency: 'EUR', aspsp: 'Boursorama Banque' }
		],
		transactions: [
			{ account_uid: 'cm', transaction_amount: { amount: '5' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: '2026-11-04', remittance_information: ['A'] },
			{ account_uid: 'bb', transaction_amount: { amount: '5' }, credit_debit_indicator: 'CRDT', status: 'BOOK', booking_date: '2026-11-04', remittance_information: ['B'] }
		]
	});
	assert.deepEqual(txs.map((t) => t.account), ['cm-00012345678', 'boursorama-00098765432']);
});
