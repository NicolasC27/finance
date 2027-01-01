import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAwaited } from '../src/lib/schedule';
import { beforePay } from '../src/lib/payday';
import { matchRefunds, type RefundClaim } from '../src/lib/refunds';
import { extractLoanRecord } from '../src/lib/loans';
import { mdToHtml } from '../src/lib/aiMarkdown';
import type { Transaction } from '../src/lib/types';

test('a detected debit due in the last 3 days and not on the statement still counts before the pay', () => {
	const item = { id: 'debit:X:2026-11-04', date: '2026-11-04', label: 'X', amount: 80, confidence: 'haute' as const };
	assert.equal(isAwaited(item, '2026-11-05'), true);
	assert.equal(isAwaited({ ...item, done: true }, '2026-11-05'), false);
	assert.equal(isAwaited({ ...item, date: '2026-10-30' }, '2026-11-05'), false);
	assert.equal(isAwaited({ ...item, id: 'loan:Y:2026-11-04' }, '2026-11-05'), false);
	const r = beforePay(1000, [item], '2026-11-05', { date: '2026-11-28', amount: 2000, label: 'Paie', estimated: false } as never);
	assert.equal(r.total, 80);
});

test('a transfer already noted against an advance is not handed out again to shared spends', () => {
	const claim = (p: Partial<RefundClaim>): RefundClaim => ({ expenseKey: 'k', source: 'manuel' as never, who: 'Camille', expected: 60, date: '2026-10-01', categoryId: 'autre' as never, auto: false, ...p });
	const claims = [claim({ expenseKey: 'a', paid: [{ key: 'K', amount: 30, date: '2026-10-10' } as never] }), claim({ expenseKey: 'b', expected: 50, shared: true })];
	const s = matchRefunds(claims, [{ key: 'K', date: '2026-10-10', amount: 30, label: 'VIR CAMILLE' }], '2026-10-20');
	assert.equal(s[0]!.refunded, 30);
	assert.notEqual(s[1]!.state, 'refunded');
});

test('loan balance adds the repayments booked after the last balance line', () => {
	const t = (date: string, amount: number, balance?: number): Transaction => ({ transaction_amount: { amount: String(Math.abs(amount)), currency: 'EUR' }, booking_date: date, value_date: date, remittance_information: ['ECHEANCE PRET'], credit_debit_indicator: amount > 0 ? 'CRDT' : 'DBIT', account: 'cm-9', ...(balance !== undefined ? { balance_after: balance } : {}) });
	const rec = extractLoanRecord('cm-9', [t('2026-08-31', 300, -10000), t('2026-09-30', 300), t('2026-10-31', 300)], { id: 'cm-9', kind: 'pret', label: 'Prêt' });
	assert.equal(rec!.balance, -9400);
});

test('AI links: host shown, no query string outside official sites', () => {
	const html = mdToHtml('[détail](https://evil.example/x?solde=1234#a) et [impôts](https://www.impots.gouv.fr/page?x=1)');
	assert.match(html, /href="https:\/\/evil\.example\/"/);
	assert.match(html, /\(evil\.example\)/);
	assert.match(html, /href="https:\/\/www\.impots\.gouv\.fr\/page\?x=1"/);
	assert.match(html, /\(impots\.gouv\.fr\)/);
});
