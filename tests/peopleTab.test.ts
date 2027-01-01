import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claimDue, matchRefunds, readClaim, totalOwed, type Credit, type RefundClaim } from '../src/lib/refunds';
import { byCategory, personKey, settleOldestFirst, shareAmount, sharePercent, tabLines } from '../src/lib/peopleTab';

const TODAY = '2026-10-20';
const spend = (o: Partial<RefundClaim>): RefundClaim => ({ expenseKey: 'a', source: 'personne', who: 'Léa', expected: 30, date: '2026-10-01', categoryId: 'loisirs', auto: false, shared: true, share: 30, ...o });
const credit = (key: string, date: string, amount: number, label = 'VIR INST M LEA MARTIN'): Credit => ({ key, date, amount, label });
const statusesOf = (claims: RefundClaim[], credits: Credit[] = []) => matchRefunds(claims, credits, TODAY);

test('ardoise : une ligne par personne, toutes ses dépenses, noms rapprochés', () => {
	const claims = [spend({}), spend({ expenseKey: 'b', who: 'lea', share: 10, expected: 20, date: '2026-09-25' }), spend({ expenseKey: 'c', who: 'Tom', share: 5, expected: 5 })];
	const origin = (k: string) => (k === 'a' ? 'cheques' : k === 'b' ? 'carte' : 'liquide') as 'cheques' | 'carte' | 'liquide';
	const lines = tabLines(statusesOf(claims), origin);
	assert.deepEqual(lines.map((l) => [personKey(l.who), l.owed, l.claims.length]), [['lea', 40, 2], ['tom', 5, 1]]);
	assert.equal(lines[0]!.since, '2026-09-25');
	assert.deepEqual(lines[0]!.byOrigin, { cheques: 30, carte: 10 });
});

test('ardoise : rendu réparti sur les plus anciennes d’abord', () => {
	const claims = [spend({ expenseKey: 'new', date: '2026-10-10', share: 15 }), spend({ expenseKey: 'old', date: '2026-09-01', share: 20, categoryId: 'alimentation' }), spend({ expenseKey: 'mid', date: '2026-09-15', share: 10 })];
	const { parts, left } = settleOldestFirst(statusesOf(claims), 25);
	assert.deepEqual(parts.map((p) => [p.expenseKey, p.amount]), [['old', 20], ['mid', 5]]);
	assert.equal(left, 0);
	assert.deepEqual(byCategory(parts), [{ categoryId: 'alimentation', amount: 20 }, { categoryId: 'loisirs', amount: 5 }]);
});

test('ardoise : paiement partiel puis le reste, et le trop-perçu', () => {
	const first = spend({ expenseKey: 'a', date: '2026-09-01', share: 20, mode: 'liquide' });
	const second = spend({ expenseKey: 'b', date: '2026-09-05', share: 10, mode: 'liquide' });
	const partial = [{ ...first, paid: [{ key: 'cash1', date: '2026-10-02', amount: 12, cash: true as const }] }, second];
	const s = statusesOf(partial);
	assert.deepEqual(s.map((x) => [x.state, x.refunded, x.remaining]), [['overdue', 12, 8], ['overdue', 0, 10]]);
	assert.equal(tabLines(s)[0]!.owed, 18);
	assert.equal(tabLines(s)[0]!.mode, 'liquide');
	const rest = settleOldestFirst(s, 25);
	assert.deepEqual(rest.parts.map((p) => [p.expenseKey, p.amount]), [['a', 8], ['b', 10]]);
	assert.equal(rest.left, 7);
});

test('liquide : jamais rapproché d’un virement, soldé par l’argent noté', () => {
	const claim = spend({ mode: 'liquide' });
	const [s] = statusesOf([claim], [credit('v', '2026-10-03', 30)]);
	assert.equal(s!.refunded, 0);
	const [paid] = statusesOf([{ ...claim, paid: [{ key: 'cash', date: '2026-10-04', amount: 30, cash: true }] }]);
	assert.equal(paid!.state, 'refunded');
	assert.equal(paid!.payments[0]!.label, 'Reçu en liquide');
});

test('cadeau : rien de dû, hors du total et de l’ardoise, le virement reste libre', () => {
	const gift = spend({ expenseKey: 'g', mode: 'cadeau' });
	const owed = spend({ expenseKey: 'o', share: 12, expected: 24, date: '2026-10-02' });
	const s = statusesOf([gift, owed], [credit('v', '2026-10-05', 12)]);
	assert.equal(claimDue(gift), 0);
	assert.deepEqual(s.map((x) => [x.state, x.remaining]), [['gift', 0], ['refunded', 0]]);
	assert.equal(totalOwed(statusesOf([gift, owed])), 12);
	assert.deepEqual(tabLines(statusesOf([gift])), []);
	assert.deepEqual(settleOldestFirst(statusesOf([gift]), 10).parts, []);
});

test('virement avec part connue : payé par le relevé, en plusieurs fois', () => {
	const claim = spend({ share: 40, expected: 80 });
	const s = statusesOf([claim], [credit('v1', '2026-10-03', 25), credit('v2', '2026-10-06', 15)]);
	assert.deepEqual([s[0]!.state, s[0]!.refunded], ['refunded', 40]);
	const handThenBank = statusesOf([{ ...claim, paid: [{ key: 'main:x', date: '2026-10-02', amount: 30 }] }], [credit('v1', '2026-10-03', 25)]);
	assert.deepEqual([handThenBank[0]!.state, handThenBank[0]!.refunded, handThenBank[0]!.payments.map((p) => p.amount)], ['refunded', 40, [30, 10]]);
});

test('compatibilité : une dépense partagée sans mode ni part se solde comme avant (40 à 110 %)', () => {
	const old: RefundClaim = { expenseKey: 'a', source: 'personne', who: 'Léa', expected: 14.6, date: '2026-10-02', categoryId: 'alimentation', auto: false, shared: true };
	const read = readClaim(old);
	assert.deepEqual(read, old);
	assert.equal(claimDue(read), 7.3);
	const [paid] = statusesOf([read], [credit('v', '2026-10-04', 7)]);
	assert.deepEqual([paid!.state, paid!.refunded], ['refunded', 7]);
	const [open] = statusesOf([read]);
	assert.equal(open!.remaining, 7.3);
	assert.equal(sharePercent(read), 50);
});

test('compatibilité : champs inconnus ou abîmés ignorés à la lecture', () => {
	const bad = { ...spend({}), mode: 'troc', share: -3, paid: [{ key: 1 }, { key: 'k', date: '2026-10-01', amount: 4 }] } as unknown as RefundClaim;
	const read = readClaim(bad);
	assert.equal(read.mode, undefined);
	assert.equal(read.share, undefined);
	assert.deepEqual(read.paid, [{ key: 'k', date: '2026-10-01', amount: 4 }]);
	assert.equal(readClaim({ ...spend({}), mode: 'virement' }).mode, undefined, 'virement est le défaut, jamais stocké');
});

test('part en % ou en €', () => {
	assert.equal(shareAmount(30, 100, '%'), 30);
	assert.equal(shareAmount(30, 50, '%'), 15);
	assert.equal(shareAmount(30, 12.5, '€'), 12.5);
	assert.equal(shareAmount(30, 31, '€'), null);
	assert.equal(shareAmount(30, 0, '%'), null);
	assert.equal(sharePercent(spend({ share: 15 })), 50);
	assert.equal(sharePercent(spend({ share: 30, mode: 'cadeau' })), 100);
});

test('form percentage of a resale is the price on the part sold', () => {
	const claim = { expenseKey: 'v', source: 'personne', who: 'A', expected: 8, sold: 6, share: 3.3, shared: true, resale: true, date: '2026-10-05', categoryId: 'loisirs', auto: false } as const;
	assert.equal(sharePercent(claim), 55);
});
