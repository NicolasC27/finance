import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	advantageLabel,
	bankDays,
	claimState,
	explainVoucherLine,
	isWawashiCredit,
	linkClaims,
	nextRefundDay,
	normalisePhone,
	parseClaimsPage,
	parseWithdrawalsPage,
	tokenExpiry,
	wawashiScheduleItems,
	wawashiView,
	yearlyUse,
	type WawashiSync
} from '../src/lib/wawashi';

const PAID_AT = '2026-03-05T09:15:00.000Z';

const expense = (id: string, date: string, name: string, amount: number, status: string, updatedAt: string, type = 'HELP', accepted: number | null = status === 'ACCEPTED' ? amount : null) => ({
	id,
	createdAt: `${date}T18:00:00.000Z`,
	updatedAt,
	name,
	amount,
	amountAccepted: accepted,
	date: `${date}T00:00:00.000+01:00`,
	status,
	category: { name: 'Ménage' },
	advantage: { type, yearlyLimit: type === 'HELP' ? 900 : 400 },
	proofDocuments: [{ url: 'https://example.invalid/proof.pdf' }]
});

const CLAIMS_BODY = {
	page: 1,
	pageSize: 50,
	total: 6,
	expenses: [
		expense('e1', '2026-02-03', 'Aide Maison Test', 20.5, 'ACCEPTED', PAID_AT),
		expense('e2', '2026-02-10', 'Aide Maison Test', 31, 'ACCEPTED', PAID_AT),
		expense('e3', '2026-02-24', 'Gîte des Essais', 40, 'ACCEPTED', '2026-03-04T08:00:00.000Z', 'HOLIDAYS'),
		expense('e4', '2026-03-12', 'Aide Maison Test', 18, 'ACCEPTED', '2026-03-20T10:00:00.000Z'),
		expense('e5', '2026-03-28', 'Aide Maison Test', 22, 'PENDING_EMPLOYER_APPROVAL', '2026-03-28T18:00:00.000Z'),
		expense('e6', '2026-03-02', 'Club Inconnu', 15, 'REJECTED', '2026-03-03T08:00:00.000Z', 'SPORT')
	]
};

const WITHDRAWALS_BODY = {
	page: 1,
	pageSize: 50,
	total: 1,
	withdrawalWallet: { iban: 'FR7600000000000000000000000', bic: 'TESTFRPP' },
	transactions: [{ id: 'w1', createdAt: PAID_AT, updatedAt: '2026-03-19T07:00:00.000Z', amount: 91.5, type: 'WITHDRAWAL', status: 'COMPLETED', iban: 'FR7600000000000000000000000', holder: 'Test' }]
};

function sync(): WawashiSync {
	return { at: '2026-04-01T08:00:00.000Z', claims: parseClaimsPage(CLAIMS_BODY)!.items, withdrawals: parseWithdrawalsPage(WITHDRAWALS_BODY)!.items };
}

test('phone numbers become +33 without the leading 0; anything else is refused', () => {
	assert.equal(normalisePhone('06 12 34 56 78'), '+33612345678');
	assert.equal(normalisePhone('+33 6 12 34 56 78'), '+33612345678');
	assert.equal(normalisePhone('0033612345678'), '+33612345678');
	assert.equal(normalisePhone('07.98.76.54.32'), '+33798765432');
	assert.equal(normalisePhone('612345678'), null);
	assert.equal(normalisePhone('00 12 34 56 78'), null);
	assert.equal(normalisePhone('+4412345678901'), null);
});

test('token expiry comes from the JWT payload', () => {
	const payload = Buffer.from(JSON.stringify({ sub: 'x', exp: 1_800_000_000 })).toString('base64url');
	assert.equal(tokenExpiry(`aaa.${payload}.sig`), 1_800_000_000_000);
	assert.equal(tokenExpiry('not-a-jwt'), null);
});

test('claims and withdrawals are parsed, the bank details never kept', () => {
	const claims = parseClaimsPage(CLAIMS_BODY)!;
	assert.equal(claims.total, 6);
	assert.equal(claims.items.length, 6);
	assert.deepEqual(
		{ ...claims.items[0] },
		{ id: 'e1', date: '2026-02-03', createdAt: '2026-02-03T18:00:00.000Z', updatedAt: PAID_AT, name: 'Aide Maison Test', amount: 20.5, accepted: 20.5, status: 'ACCEPTED', advantage: 'HELP', yearlyLimit: 900, category: 'Ménage' }
	);
	assert.equal(claims.items[4]!.accepted, undefined);
	const w = parseWithdrawalsPage(WITHDRAWALS_BODY)!;
	assert.deepEqual(w.items, [{ id: 'w1', createdAt: PAID_AT, updatedAt: '2026-03-19T07:00:00.000Z', amount: 91.5, status: 'COMPLETED' }]);
	assert.ok(!JSON.stringify(w).includes('FR76'));
	assert.equal(parseClaimsPage({ items: [] }), null);
	assert.equal(parseWithdrawalsPage(null), null);
});

test('statuses: known ones mapped, unknown ones neutral', () => {
	assert.equal(claimState('ACCEPTED'), 'accepted');
	assert.equal(claimState('PENDING_EMPLOYER_APPROVAL'), 'pending');
	assert.equal(claimState('PENDING_REVIEW'), 'pending');
	assert.equal(claimState('REJECTED'), 'rejected');
	assert.equal(claimState('SOMETHING_NEW'), 'unknown');
	assert.equal(advantageLabel('HELP'), 'Services à la personne');
	assert.equal(advantageLabel('SPORT_CLUB'), 'Sport club');
});

test('a withdrawal takes the claims touched when it was made, then the earlier accepted ones that fit', () => {
	const s = sync();
	const links = linkClaims(s.claims, s.withdrawals);
	assert.equal(links.get('e1'), 'w1');
	assert.equal(links.get('e2'), 'w1');
	assert.equal(links.get('e3'), 'w1');
	assert.equal(links.has('e4'), false);
	assert.equal(links.has('e5'), false);
	const exactOnly = linkClaims(s.claims, [{ ...s.withdrawals[0]!, amount: 51.5 }]);
	assert.equal(exactOnly.has('e3'), false);
});

test('the bank credit of a withdrawal is found after it, at the same amount', () => {
	const s = sync();
	assert.equal(bankDays(s.withdrawals, [{ date: '2026-03-01', amount: 91.5 }, { date: '2026-03-19', amount: 91.5 }]).get('w1'), '2026-03-19');
	assert.equal(bankDays(s.withdrawals, [{ date: '2026-03-19', amount: 90 }]).has('w1'), false);
});

test('next refund: the last withdrawal one month on, plus the days it took to reach the bank', () => {
	assert.equal(nextRefundDay('2026-03-05', 14, '2026-04-01'), '2026-04-19');
	assert.equal(nextRefundDay('2026-03-05', 14, '2026-04-25'), '2026-05-19');
	assert.equal(nextRefundDay('2026-01-31', 0, '2026-02-01'), '2026-02-28');
});

test('view: paid, validated and pending claims, with the expected day of what is still due', () => {
	const credits = [{ date: '2026-03-20', amount: 91.5 }];
	const v = wawashiView(sync(), credits, '2026-04-01');
	const step = (id: string) => v.claims.find((c) => c.id === id)!.step;
	assert.equal(step('e1'), 'paid');
	assert.equal(v.claims.find((c) => c.id === 'e1')!.paidOn, '2026-03-20');
	assert.equal(v.claims.find((c) => c.id === 'e1')!.onStatement, true);
	assert.equal(step('e4'), 'accepted');
	assert.equal(step('e5'), 'pending');
	assert.equal(step('e6'), 'rejected');
	assert.equal(v.lag, 15);
	assert.deepEqual(v.toRefund, { accepted: 18, pending: 22 });
	assert.equal(v.refunds.length, 1);
	assert.equal(v.refunds[0]!.date, '2026-04-20');
	assert.equal(v.refunds[0]!.amount, 18);
	assert.equal(v.refunds[0]!.source, 'next');
	assert.deepEqual(v.banked, ['2026-03-20:91.5']);
	assert.equal(v.claims[0]!.id, 'e5');
});

test('view: a withdrawal on its way is due its creation day plus the last lag', () => {
	const s = sync();
	s.withdrawals.push({ id: 'w2', createdAt: '2026-04-05T09:00:00.000Z', updatedAt: '2026-04-05T09:00:00.000Z', amount: 18, status: 'PENDING' });
	s.claims = s.claims.map((c) => (c.id === 'e4' ? { ...c, updatedAt: '2026-04-05T09:00:00.000Z' } : c));
	const v = wawashiView(s, [], '2026-04-06');
	assert.equal(v.claims.find((c) => c.id === 'e4')!.step, 'sent');
	assert.equal(v.lag, 14);
	assert.deepEqual(
		v.refunds.map((r) => [r.date, r.amount, r.source]),
		[['2026-04-19', 18, 'transfer']]
	);
});

test('schedule: one income per expected refund, gone once the WAWASHI credit of its amount is there', () => {
	const credits = [{ date: '2026-03-20', amount: 91.5 }];
	const v = wawashiView(sync(), credits, '2026-04-01');
	const items = wawashiScheduleItems(v, credits, '2026-04-01', '2027-04-01');
	assert.equal(items.length, 1);
	assert.equal(items[0]!.kind, 'income');
	assert.equal(items[0]!.amount, 18);
	assert.equal(items[0]!.date, '2026-04-20');
	assert.equal(items[0]!.confidence, 'moyenne');
	assert.match(items[0]!.estimate!, /^≈ vers le /);
	const landed = [...credits, { date: '2026-04-18', amount: 18 }];
	assert.equal(wawashiScheduleItems(wawashiView(sync(), landed, '2026-04-19'), landed, '2026-04-19', '2027-04-19').length, 0);
	assert.equal(wawashiScheduleItems(v, credits, '2026-04-01', '2026-04-10').length, 0);
});

test('yearly use per advantage, pending apart, refused left out', () => {
	const v = wawashiView(sync(), [], '2026-04-01');
	const uses = yearlyUse(v.claims, '2026');
	const help = uses.find((u) => u.type === 'HELP')!;
	assert.deepEqual({ used: help.used, pending: help.pending, limit: help.limit }, { used: 69.5, pending: 22, limit: 900 });
	assert.equal(uses.find((u) => u.type === 'HOLIDAYS')!.used, 40);
	assert.equal(uses.some((u) => u.type === 'SPORT'), false);
});

test('the activity statement « chèques » line: Wawashi of the month + 5 %, culture and yearly fees when they close it', () => {
	const v = wawashiView(sync(), [], '2026-04-01');
	const lines = explainVoucherLine(
		[
			{ mois: '2026-02', cheques: -186.08 },
			{ mois: '2026-03', cheques: -50 },
			{ mois: '2026-04' }
		],
		v.claims,
		[{ date: '2026-03-02', montant: 30 }]
	);
	assert.equal(lines.length, 2);
	assert.deepEqual(lines[0], { mois: '2026-02', line: 186.08, wawashi: 91.5, fee: 4.58, culture: 30, yearly: 60, rest: 0 });
	assert.equal(lines[1]!.wawashi, 0);
	assert.equal(lines[1]!.rest, 50);
});

test('bank labels of a Wawashi refund', () => {
	assert.equal(isWawashiCredit('VIR INST WAWASHI AVANTAGES TEST'), true);
	assert.equal(isWawashiCredit('VIR SEPA SALAIRE'), false);
});
