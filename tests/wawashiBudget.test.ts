import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wawashiBudget, type WawashiBankCredit, type WawashiClaim, type WawashiSpend, type WawashiSync } from '../src/lib/wawashi';

const W_AT = '2026-10-07T09:00:00.000Z';
const claim = (id: string, date: string, amount: number, advantage: string, name: string): WawashiClaim => ({ id, date, createdAt: `${date}T10:00:00.000Z`, updatedAt: W_AT, name, amount, status: 'ACCEPTED', advantage });
const sync = (claims: WawashiClaim[], amount: number): WawashiSync => ({ at: '2026-11-01T00:00:00.000Z', claims, withdrawals: [{ id: 'w1', createdAt: W_AT, updatedAt: W_AT, amount, status: 'COMPLETED' }] });
const CREDIT: WawashiBankCredit = { key: 'k-credit', date: '2026-10-22', amount: 107, label: 'WAWASHI AVANTAGES', categoryId: 'revenus' };

test('a refund for two claims leaves the budget and nets each spend in its category, else by advantage', () => {
	const s = sync([claim('a', '2026-09-10', 80, 'HELP', 'Aide à domicile'), claim('b', '2026-09-20', 27, 'HOLIDAYS', 'Camping')], 107);
	const spends: WawashiSpend[] = [{ key: 's1', date: '2026-10-06', amount: 80, categoryId: 'logement' }];
	const r = wawashiBudget(s, [CREDIT], spends);
	assert.match(r.excluded.get('k-credit')!, /2 lignes/);
	assert.deepEqual(r.lines.map((l) => [l.booking_date, l.transaction_amount.amount, l.credit_debit_indicator, l.virtual_category, l.remittance_information[0]]), [
		['2026-10-22', '80.00', 'CRDT', 'logement', 'Remboursement Wawashi · Aide à domicile'],
		['2026-10-22', '27.00', 'CRDT', 'vacances', 'Remboursement Wawashi · Camping']
	]);
	assert.match(r.lines[0]!.note!, /la dépense du/);
	assert.match(r.lines[1]!.note!, /l’avantage Vacances/);
});

test('what the claims do not explain stays in the credit’s category', () => {
	const r = wawashiBudget(sync([claim('a', '2026-09-10', 100, 'OTHER_THING', 'Sport')], 107), [CREDIT], []);
	assert.deepEqual(r.lines.map((l) => [l.transaction_amount.amount, l.virtual_category]), [['100.00', 'revenus'], ['7.00', 'revenus']]);
});

test('nothing changes without a Wawashi read, without the bank credit, or when the claims exceed it', () => {
	assert.equal(wawashiBudget(undefined, [CREDIT], []).lines.length, 0);
	const s = sync([claim('a', '2026-09-10', 107, 'HELP', 'Aide')], 107);
	assert.equal(wawashiBudget(s, [], []).excluded.size, 0);
	assert.equal(wawashiBudget(s, [{ ...CREDIT, date: '2026-12-30' }], []).excluded.size, 0, 'too long after the withdrawal');
	const over = sync([claim('a', '2026-09-10', 107, 'HELP', 'Aide'), claim('b', '2026-09-11', 5, 'HELP', 'Aide')], 107);
	over.claims[1]!.updatedAt = W_AT;
	assert.equal(wawashiBudget(over, [CREDIT], []).excluded.size, 0);
});

test('a spend too far from the claim or already used falls back to the advantage', () => {
	const s = sync([claim('a', '2026-09-10', 50, 'HELP', 'A'), claim('b', '2026-09-12', 57, 'HELP', 'B')], 107);
	const spends: WawashiSpend[] = [{ key: 's1', date: '2026-12-30', amount: 50, categoryId: 'loisirs' }];
	assert.deepEqual(wawashiBudget(s, [CREDIT], spends).lines.map((l) => l.virtual_category), ['logement', 'logement']);
});
