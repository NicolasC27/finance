import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Transaction } from '../src/lib/types';
import { txKey } from '../src/lib/categories';
import { emptyPortage, portageEntries, type PortageData, type Payslip } from '../src/lib/portage';
import { creditDay, mealDaysLeft, mergeSwile, parseOperationsPage, parseWallets, walletOfKind, type SwileOperation } from '../src/lib/swile';

const money = (value: number) => ({ value, currency: { iso3: 'EUR', decimalPosition: 0 } });

const WALLETS = {
	wallets: [
		{ id: 'w1', type: 'gift', subType: 'CULTURE', label: 'Culture', balance: money(120), dailyAvailableBalance: money(120), expireOn: '2027-09-30T00:00:00.000+02:00', archivedAt: null },
		{ id: 'w2', type: 'meal_voucher', subType: null, label: 'Meal vouchers', balance: money(143.5), dailyAvailableBalance: money(25), archivedAt: null },
		{ id: 'w3', type: 'currency', subType: null, label: 'Personal wallet', balance: money(0), archivedAt: null },
		{ id: 'w4', type: 'meal_voucher', subType: null, label: 'Old', balance: money(9), archivedAt: '2025-01-01' }
	]
};

const tx = (status: string, method: string, wallet: { type: string; subType: string | null } | null, cents: number) => ({ type: 'ORIGIN', status, paymentMethod: method, wallet, amount: { value: cents } });
const MEAL = { type: 'meal_voucher', subType: null };
const CULTURE = { type: 'gift', subType: 'CULTURE' };

const PAGE = {
	itemsCount: 5,
	hasMore: true,
	nextCursor: '2026-10-01T12:00:00.000+02:00',
	items: [
		{ id: 'op1', type: 'Operations::Merchant', displayType: 'Payment', name: 'Trattoria Test', date: '2026-10-20T12:42:17.000+02:00', amount: { value: -2910 }, transactions: [tx('CAPTURED', 'Wallets::MealVoucherWallet', MEAL, -2500), tx('CAPTURED', 'CreditCard', null, -410)] },
		{ id: 'op2', type: 'Operations::Merchant', displayType: 'Error during the payment', name: 'Cave Test', date: '2026-10-18T19:00:00.000+02:00', amount: { value: -8000 }, transactions: [{ type: 'ORIGIN', status: 'DECLINED', paymentMethod: null, wallet: null, amount: { value: -8000 } }] },
		{ id: 'op3', type: 'Operations::Emission', displayType: 'Credit', name: 'Meal vouchers credit', date: '2026-10-02T11:01:21.501+02:00', amount: { value: 20000 }, transactions: [tx('VALIDATED', 'Wallets::MealVoucherWallet', MEAL, 20000)] },
		{ id: 'op4', type: 'Operations::Merchant', displayType: 'Payment', name: 'Librairie Test', date: '2026-10-05T16:00:00.000+02:00', amount: { value: -3000 }, transactions: [tx('CAPTURED', 'Wallets::GiftWallet', CULTURE, -3000)] },
		{ id: 'op5', type: 'Operations::Emission', displayType: 'Credit', name: 'Culture', date: '2026-10-01T09:00:00.000+02:00', amount: { value: 15000 }, transactions: [tx('VALIDATED', 'Wallets::GiftWallet', CULTURE, 15000)] }
	]
};

test('wallets: meal vouchers with what is left today, culture with its end date; other and archived wallets left out', () => {
	assert.deepEqual(parseWallets(WALLETS), [
		{ kind: 'culture', label: 'Culture', balance: 120, expireOn: '2027-09-30' },
		{ kind: 'meal', label: 'Titres-restaurant', balance: 143.5, today: 25 }
	]);
	assert.equal(parseWallets({ nope: true }), null);
});

test('operations: only the part each wallet paid, in euros; declined payments left out; credits marked', () => {
	const page = parseOperationsPage(PAGE)!;
	assert.deepEqual(
		page.operations.map((o) => [o.id, o.date, o.wallet, o.amount, o.kind]),
		[
			['op1:meal', '2026-10-20', 'meal', -25, 'payment'],
			['op3:meal', '2026-10-02', 'meal', 200, 'credit'],
			['op4:culture', '2026-10-05', 'culture', -30, 'payment'],
			['op5:culture', '2026-10-01', 'culture', 150, 'credit']
		]
	);
	assert.equal(page.next, '2026-10-01T12:00:00.000+02:00');
	assert.equal(page.oldest, '2026-10-01');
	assert.equal(parseOperationsPage({ ...PAGE, hasMore: false })!.next, null);
	assert.equal(parseOperationsPage([]), null);
});

const typed = (): PortageData => ({
	...emptyPortage(),
	swile: [
		{ id: 'sw-a', date: '2026-10-20', montant: 25, libelle: 'Resto', categoryId: 'alimentation' },
		{ id: 'sw-b', date: '2026-10-21', montant: 12, libelle: 'Snack', categoryId: 'alimentation' }
	],
	cheques: { credits: [{ id: 'cc-a', date: '2026-09-30', montant: 150, libelle: 'septembre 2026' }], depenses: [{ id: 'cd-a', date: '2026-10-05', montant: 30, libelle: 'Livres', categoryId: 'loisirs' }] }
});

test('merge: imported entries stand for the hand-typed ones (same day and amount; a credit within 45 days), the others stay', () => {
	const ops = parseOperationsPage(PAGE)!.operations;
	const r = mergeSwile(typed(), parseWallets(WALLETS)!, ops, '2026-10-22T08:00:00.000Z');
	assert.deepEqual(r.data.swile!.map((s) => [s.id, s.montant, s.categoryId, s.subId]), [
		['sw:op1:meal', 25, 'alimentation', 'restaurants'],
		['sw-b', 12, 'alimentation', undefined]
	]);
	assert.deepEqual(r.data.cheques.depenses.map((d) => [d.id, d.montant]), [['sw:op4:culture', 30]]);
	assert.deepEqual(r.data.cheques.credits.map((c) => [c.id, c.montant]), [['sw:op5:culture', 150]]);
	assert.equal(r.added, 3);
	assert.equal(r.replaced, 3);
	assert.equal(r.data.swileSync!.from, '2026-10-01');
	assert.equal(r.data.swileSync!.wallets.length, 2);
});

test('merge again: nothing new, the category the user changed is kept, the start day stays the oldest one', () => {
	const ops = parseOperationsPage(PAGE)!.operations;
	const first = mergeSwile(typed(), [], ops, '2026-10-22T08:00:00.000Z').data;
	const edited: PortageData = { ...first, swile: first.swile!.map((s) => (s.id === 'sw:op1:meal' ? { id: s.id, date: s.date, montant: s.montant, libelle: s.libelle, categoryId: 'loisirs' as const } : s)) };
	const later: SwileOperation[] = ops.filter((o) => o.id === 'op1:meal');
	const r = mergeSwile(edited, [], later, '2026-10-23T08:00:00.000Z');
	assert.equal(r.added, 0);
	assert.equal(r.replaced, 0);
	const meal = r.data.swile!.find((s) => s.id === 'sw:op1:meal')!;
	assert.equal(meal.categoryId, 'loisirs');
	assert.equal(meal.subId, undefined);
	assert.equal(r.data.swileSync!.from, '2026-10-01');
});

test('a refund on the meal card comes back as a negative spend', () => {
	const r = mergeSwile(emptyPortage(), [], [{ id: 'op9:meal', date: '2026-10-10', name: 'Remboursement', wallet: 'meal', amount: 8.5, kind: 'refund' }], '2026-10-11T00:00:00.000Z');
	assert.equal(r.data.swile![0]!.montant, -8.5);
});

test('meal days left at the daily cap', () => {
	assert.equal(mealDaysLeft(143.5, 25), 5);
	assert.equal(mealDaysLeft(150, 25), 6);
	assert.equal(mealDaysLeft(10, 0), 0);
});

test('budget: once Swile is read, a month no longer counts its unspent meal vouchers as spent', () => {
	const payslip = { mois: '2026-10', netPaye: 3000, rembFrais: 0, titresRestaurant: { nombre: 10, partSalariale: 50, partPatronale: 50 } } as unknown as Payslip;
	const base: PortageData = { ...emptyPortage(), paies: [payslip], swile: [{ id: 'sw:x:meal', date: '2026-10-20', montant: 25, libelle: 'Trattoria Test', categoryId: 'alimentation', subId: 'restaurants' }] };
	const labels = (d: PortageData) => portageEntries(d, [] as Transaction[], txKey, () => 'alimentation').map((t) => t.remittance_information[0]);
	assert.ok(labels(base).some((l) => l?.startsWith('Repas en titres-restaurant')), 'without a Swile read the rest of the month is a lump');
	const synced: PortageData = { ...base, swileSync: { at: '2026-10-22T08:00:00.000Z', from: '2026-09-01', wallets: [] } };
	assert.ok(!labels(synced).some((l) => l?.startsWith('Repas en titres-restaurant')), 'with it the real meals only');
	assert.ok(labels(synced).includes('Payé en Swile : Trattoria Test'));
});

test('meal credits are kept and date the payslip’s titres-restaurant on the day Swile credited them', () => {
	const ops = parseOperationsPage(PAGE)!.operations;
	const sync = mergeSwile(emptyPortage(), [], ops, '2026-10-22T08:00:00.000Z').data.swileSync!;
	assert.deepEqual(sync.credits, [{ date: '2026-10-02', amount: 200 }]);
	assert.equal(creditDay(sync.credits, '2026-09-30', 200), '2026-10-02');
	assert.equal(creditDay(sync.credits, '2026-09-30', 199), null, 'another amount');
	assert.equal(creditDay(sync.credits, '2026-07-31', 200), null, 'too long after the month');
	const payslip = { mois: '2026-09', netPaye: 3000, rembFrais: 0, titresRestaurant: { nombre: 10, partSalariale: 100, partPatronale: 100 } } as unknown as Payslip;
	const income = (d: PortageData) => portageEntries(d, [] as Transaction[], txKey, () => 'alimentation').find((t) => t.remittance_information[0]?.startsWith('Titres-restaurant Swile'))!;
	assert.equal(income({ ...emptyPortage(), paies: [payslip] }).booking_date, '2026-09-30', 'no Swile read: end of the pay month');
	assert.equal(income({ ...emptyPortage(), paies: [payslip], swileSync: sync }).booking_date, '2026-10-02');
});

test('walletOfKind adds up the wallets of a kind: one culture wallet per grant, the nearest expiry with money', () => {
	const wallets = [
		{ kind: 'culture' as const, label: 'Culture', balance: 120.5, expireOn: '2027-01-31' },
		{ kind: 'culture' as const, label: 'Culture', balance: 500, expireOn: '2027-12-31' },
		{ kind: 'culture' as const, label: 'Culture', balance: 0, expireOn: '2026-12-31' },
		{ kind: 'meal' as const, label: 'Titres-restaurant', balance: 80, today: 25 }
	];
	assert.deepEqual(walletOfKind(wallets, 'culture'), { kind: 'culture', label: 'Culture', balance: 620.5, expireOn: '2027-01-31' });
	assert.deepEqual(walletOfKind(wallets, 'meal'), { kind: 'meal', label: 'Titres-restaurant', balance: 80, today: 25 });
	assert.equal(walletOfKind([], 'culture'), null);
	assert.equal(walletOfKind(undefined, 'meal'), null);
});

