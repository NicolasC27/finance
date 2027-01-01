import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkHandTransfers, matchRefunds, transferFor, type Credit, type RefundClaim } from '../src/lib/refunds';
import { shareBudget } from '../src/lib/shareBudget';

const credit = (key: string, date: string, amount: number, label: string): Credit => ({ key, date, amount, label });

const CREDITS = [
	credit('c1', '2026-10-20', 30, 'VIR INST M. DUPONT JEAN'),
	credit('c2', '2026-10-21', 30, 'REMBOURSEMENT CARTE BOUTIQUE'),
	credit('c3', '2026-10-25', 45, 'VIR SEPA MME MARTIN LEA')
];

test('one transfer of that amount in the window: tied; none, too old or before the spend: none', () => {
	const given = { amount: 30, noted: '2026-10-22', who: 'Karim', since: '2026-10-01' };
	assert.equal(transferFor(given, CREDITS, new Set())?.key, 'c1', 'the shop refund is no transfer');
	assert.equal(transferFor({ ...given, amount: 31 }, CREDITS, new Set()), null);
	assert.equal(transferFor({ ...given, noted: '2026-12-20' }, CREDITS, new Set()), null, 'more than 45 days later');
	assert.equal(transferFor({ ...given, since: '2026-10-21' }, CREDITS, new Set()), null, 'landed before the spend');
	assert.equal(transferFor(given, CREDITS, new Set(['c1'])), null, 'already tied');
});

test('several transfers of that amount: the person’s name decides, else nothing', () => {
	const two = [...CREDITS, credit('c4', '2026-10-23', 30, 'VIR INST KARIM B')];
	assert.equal(transferFor({ amount: 30, noted: '2026-10-24', who: 'Karim', since: '2026-10-01' }, two, new Set())?.key, 'c4');
	assert.equal(transferFor({ amount: 30, noted: '2026-10-24', who: 'Sam', since: '2026-10-01' }, two, new Set()), null);
});

const claim = (expenseKey: string, date: string, expected: number, share: number, paid: RefundClaim['paid']): RefundClaim => ({ expenseKey, source: 'personne', who: 'Léa', expected, date, categoryId: 'alimentation', auto: false, shared: true, share, paid });

test('a transfer noted by hand for two spends is tied once its credit is there, and it leaves the budget', () => {
	const claims = [claim('e1', '2026-10-02', 60, 30, [{ key: 'main:2026-10-26:x', date: '2026-10-26', amount: 30 }]), claim('e2', '2026-10-10', 30, 15, [{ key: 'main:2026-10-26:x', date: '2026-10-26', amount: 15 }])];
	assert.deepEqual(linkHandTransfers(claims, CREDITS.slice(0, 2)), claims, 'not imported yet');
	const linked = linkHandTransfers(claims, CREDITS);
	assert.deepEqual(linked.map((c) => c.paid!.map((p) => [p.key, p.date, p.amount])), [[['c3', '2026-10-25', 30]], [['c3', '2026-10-25', 15]]]);
	const statuses = matchRefunds(linked, CREDITS, '2026-10-30');
	assert.deepEqual(statuses.map((s) => [s.state, s.refunded]), [['refunded', 30], ['refunded', 15]]);
	assert.equal(statuses[0]!.payments[0]!.label, 'VIR SEPA MME MARTIN LEA');
	const money = (k: string) => (k === 'c3' ? { date: '2026-10-25', amount: 45, categoryId: 'revenus' as const, label: 'VIR SEPA MME MARTIN LEA' } : undefined);
	const effect = shareBudget(statuses, () => ({ label: 'Courses', categoryId: 'alimentation' }), money, null);
	assert.ok(effect.excluded.has('c3'), 'the transfer is not counted a second time');
});

test('a credit tied by hand is never allocated again to another claim of that person', () => {
	const plain: RefundClaim = { expenseKey: 'e3', source: 'personne', who: 'Dupont', expected: 30, date: '2026-10-05', categoryId: 'loisirs', auto: false };
	const tied = { ...plain, expenseKey: 'e4', paid: [{ key: 'c1', date: '2026-10-20', amount: 30 }] };
	const statuses = matchRefunds([plain, tied], CREDITS, '2026-10-30');
	assert.equal(statuses[0]!.refunded, 0);
	assert.equal(statuses[1]!.state, 'refunded');
});
