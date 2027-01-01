import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchRefunds, readClaim, type Credit, type RefundClaim } from '../src/lib/refunds';
import { resaleView, shareBudget, shareKind, type MoneyIn, type SpendInfo } from '../src/lib/shareBudget';
import { reserveAsSalary, voucherCostRatio, emptyPortage, type PortageData } from '../src/lib/portage';
import { monthTotals } from '../src/lib/totals';
import type { CategoryId, Transaction } from '../src/lib/types';

const TODAY = '2026-10-20';
const TR = { nombre: 22, partSalariale: 158.40, partPatronale: 158.40 };

function portage(months: { mois: string; brut: number; sal?: number; pat?: number; taux?: number }[]): PortageData {
	return {
		...emptyPortage(),
		compte: { periode: '2026-10', mois: months.map((m) => ({ mois: m.mois, brut: m.brut, ...(m.sal !== undefined ? { chargesSalariales: -m.sal } : {}), ...(m.pat !== undefined ? { chargesPatronales: -m.pat } : {}) })) },
		paies: months.map((m) => ({ mois: m.mois, brut: m.brut, titresRestaurant: TR, rembFrais: 0, netPaye: 1, ...(m.taux !== undefined ? { pas: { base: 4000, taux: m.taux, montant: 40 * m.taux } } : {}) }))
	};
}

const OCTOBER = portage([
	{ mois: '2026-09', brut: 5000, sal: 1000, pat: 2000, taux: 5 },
	{ mois: '2026-10', brut: 6000, sal: 1250 + TR.partSalariale, pat: 3200 + TR.partPatronale, taux: 6 }
]);
const RATIO = voucherCostRatio(OCTOBER)!;

const tx = (key: string, date: string, amount: number, label: string, category: CategoryId, source: Transaction['source'] = 'cm-csv'): Transaction & { key: string } => ({
	key,
	transaction_amount: { amount: Math.abs(amount).toFixed(2), currency: 'EUR' },
	booking_date: date,
	value_date: date,
	remittance_information: [label],
	credit_debit_indicator: amount >= 0 ? 'CRDT' : 'DBIT',
	source,
	virtual_category: category
});

/** Budget of a month the way transfers.svelte.ts builds it: operations left out, computed lines added. */
function budgetOf(ops: (Transaction & { key: string })[], claims: RefundClaim[], credits: Credit[] = [], ratio = RATIO, month = '2026-10') {
	const statuses = matchRefunds(claims, credits, TODAY);
	const spends = new Map<string, SpendInfo>(ops.filter((o) => o.credit_debit_indicator === 'DBIT').map((o) => [o.key, { label: o.remittance_information[0]!, categoryId: o.virtual_category! }]));
	const money = new Map<string, MoneyIn>(ops.filter((o) => o.credit_debit_indicator === 'CRDT').map((o) => [o.key, { date: o.booking_date, amount: Number(o.transaction_amount.amount), categoryId: o.virtual_category!, label: o.remittance_information[0]! }]));
	const effect = shareBudget(statuses, (k) => spends.get(k), (k) => money.get(k), ratio);
	const txs = [...ops.filter((o) => !effect.excluded.has(o.key)), ...effect.lines];
	return { statuses, effect, totals: monthTotals(txs, month, (t) => t.virtual_category!) };
}

test('ratio : net avant impôt par € de coût employeur, titres-restaurant retirés des charges', () => {
	assert.equal(RATIO.month, '2026-10');
	assert.equal(RATIO.beforeTax, 0.5163, '(6000 − 1250) / (6000 + 3200)');
	assert.equal(RATIO.afterTax, 0.4853);
	assert.equal(RATIO.taxRate, 6);
	const noTr = voucherCostRatio({ ...OCTOBER, paies: OCTOBER.paies.map((p) => ({ ...p, titresRestaurant: undefined })) })!;
	assert.ok(noTr.beforeTax < RATIO.beforeTax, 'charges with the meal vouchers left in lower the ratio');
});

test('ratio : le mois le plus récent qui a les champs, sinon null', () => {
	const partial = portage([{ mois: '2026-09', brut: 5000, sal: 1000, pat: 2000 }, { mois: '2026-10', brut: 6000 }]);
	const r = voucherCostRatio(partial)!;
	assert.equal(r.month, '2026-09');
	assert.equal(r.taxRate, 0);
	assert.equal(r.afterTax, r.beforeTax);
	assert.equal(voucherCostRatio(emptyPortage()), null);
	assert.equal(voucherCostRatio({ ...partial, paies: [] }), null, 'no payslip, no ratio');
});

const resale = (o: Partial<RefundClaim> = {}): RefundClaim => ({ expenseKey: 'v', source: 'personne', who: 'Léa', expected: 66, share: 36.3, shared: true, resale: true, mode: 'liquide', date: '2026-10-05', categoryId: 'loisirs', auto: false, ...o });
const voucherSpend = tx('v', '2026-10-05', -66, 'Livres', 'loisirs', 'portage');
const voucherCredit = tx('vc', '2026-10-01', 300, 'Chèques culture', 'revenus', 'portage');

test('revente en liquide : la dépense sort, le liquide ne compte pas, la décote baisse les revenus', () => {
	const cash = tx('cash1', '2026-10-07', 36.3, 'Léa', 'loisirs', 'cash');
	const claim = resale({ paid: [{ key: 'cash1', date: '2026-10-07', amount: 36.3, cash: true }] });
	const { effect, totals, statuses } = budgetOf([voucherCredit, voucherSpend, cash], [claim]);
	assert.equal(shareKind(claim), 'resale');
	assert.deepEqual([...effect.excluded.keys()].sort(), ['cash1', 'v']);
	assert.deepEqual(effect.lines.map((l) => [l.booking_date, l.credit_debit_indicator, l.transaction_amount.amount, l.virtual_category, l.remittance_information[0]]), [['2026-10-05', 'DBIT', '29.70', 'revenus', 'Décote revente chèques culture · Livres']]);
	assert.equal(totals.byCategory.get('loisirs'), undefined, 'Loisirs untouched');
	assert.equal(totals.income, 270.3);
	const view = resaleView(statuses[0]!, RATIO);
	assert.equal(view.received, 36.3);
	assert.ok(view.paid);
	assert.equal(view.cost, 34.08);
	assert.equal(view.gain, 2.22);
	assert.ok(view.gainAfterTax! > view.gain!);
	assert.match(effect.lines[0]!.note!, /gain réel ≈ \+2,22/);
});

test('revente pas encore payée : la décote attendue, le gain sur le prix convenu', () => {
	const { effect, statuses } = budgetOf([voucherSpend], [resale()]);
	assert.equal(effect.lines.length, 1);
	assert.equal(effect.lines[0]!.transaction_amount.amount, '29.70');
	const view = resaleView(statuses[0]!, RATIO);
	assert.equal(view.paid, false);
	assert.equal(view.received, 36.3);
	assert.equal(resaleView(statuses[0]!, null).gain, null);
});

test('revente payée par virement : le virement rapproché sort du budget, sans double compte', () => {
	const transfer = tx('vir1', '2026-10-10', 36.3, 'VIR INST M LEA MARTIN', 'revenus');
	const credits: Credit[] = [{ key: 'vir1', date: '2026-10-10', amount: 36.3, label: 'VIR INST M LEA MARTIN' }];
	const { effect, totals, statuses } = budgetOf([voucherCredit, voucherSpend, transfer], [resale({ mode: undefined })], credits);
	assert.equal(statuses[0]!.state, 'refunded');
	assert.ok(effect.excluded.has('vir1'));
	assert.equal(totals.income, 270.3);
	assert.equal(totals.expenses, 0);
});

const part = (o: Partial<RefundClaim> = {}): RefundClaim => ({ expenseKey: 'c', source: 'personne', who: 'Léa', expected: 80, share: 40, shared: true, date: '2026-09-28', categoryId: 'alimentation', auto: false, ...o });
const cardSpend = tx('c', '2026-09-28', -80, 'RESTAURANT', 'alimentation');

test('ma part seulement : le mois de la dépense ne compte que ma part, le virement d’après ne compte pas', () => {
	const transfer = tx('vir2', '2026-10-03', 40, 'VIR LEA MARTIN', 'revenus');
	const credits: Credit[] = [{ key: 'vir2', date: '2026-10-03', amount: 40, label: 'VIR LEA MARTIN' }];
	const claims = [part()];
	const sept = budgetOf([cardSpend, transfer], claims, credits, RATIO, '2026-09');
	assert.equal(shareKind(claims[0]!), 'part');
	assert.equal(sept.totals.byCategory.get('alimentation'), 40);
	assert.deepEqual(sept.effect.lines.map((l) => [l.booking_date, l.credit_debit_indicator, l.transaction_amount.amount, l.virtual_category]), [['2026-09-28', 'CRDT', '40.00', 'alimentation']]);
	const oct = budgetOf([cardSpend, transfer], claims, credits, RATIO, '2026-10');
	assert.equal(oct.totals.income, 0);
	assert.equal(oct.totals.expenses, 0);
});

test('ma part seulement, rendu en liquide : la ligne « Reçu en liquide » sort du budget', () => {
	const cash = tx('cash2', '2026-10-02', 40, 'Léa', 'alimentation', 'cash');
	const claims = [part({ mode: 'liquide', paid: [{ key: 'cash2', date: '2026-10-02', amount: 40, cash: true }] })];
	const sept = budgetOf([cardSpend, cash], claims, [], RATIO, '2026-09');
	const oct = budgetOf([cardSpend, cash], claims, [], RATIO, '2026-10');
	assert.equal(sept.totals.byCategory.get('alimentation'), 40);
	assert.ok(oct.effect.excluded.has('cash2'));
	assert.equal(oct.totals.byCategory.get('alimentation'), undefined);
	assert.equal(budgetOf([cardSpend], [part({ mode: 'cadeau' })], [], RATIO, '2026-09').totals.byCategory.get('alimentation'), 80, 'a gift stays my expense');
});

test('anciennes demandes sans part : rien ne change (le virement reste à compenser comme avant)', () => {
	const transfer = tx('vir3', '2026-10-03', 40, 'VIR LEA MARTIN', 'revenus');
	const credits: Credit[] = [{ key: 'vir3', date: '2026-10-03', amount: 40, label: 'VIR LEA MARTIN' }];
	const old = [part({ share: undefined }), { ...part({ expenseKey: 'adv', share: undefined, shared: undefined, expected: 25, date: '2026-09-29' }) }];
	const { effect, statuses } = budgetOf([cardSpend, transfer], old, credits, RATIO, '2026-09');
	assert.deepEqual(old.map(shareKind), ['net', 'net']);
	assert.equal(effect.lines.length, 0);
	assert.equal(effect.excluded.size, 0);
	assert.equal(statuses[0]!.state, 'refunded', 'the old range settling still matches the transfer');
	const health: RefundClaim = { expenseKey: 'h', source: 'sante', who: 'Sécu + mutuelle', expected: 30, date: '2026-10-01', categoryId: 'sante', auto: true, share: 10, shared: true };
	assert.equal(shareKind(health), 'net');
	assert.deepEqual(readClaim({ ...part({ share: undefined }), resale: true }).resale, undefined, 'a resale needs a share');
	assert.equal(readClaim(resale()).resale, true);
});

test('un virement qui paie une ancienne demande et une part : chaque morceau à sa place, une seule fois', () => {
	const advance: RefundClaim = { expenseKey: 'a', source: 'personne', who: 'Léa', expected: 20, date: '2026-09-20', categoryId: 'loisirs', auto: false };
	const transfer = tx('vir4', '2026-10-03', 70, 'VIR LEA MARTIN', 'revenus');
	const credits: Credit[] = [{ key: 'vir4', date: '2026-10-03', amount: 70, label: 'VIR LEA MARTIN' }];
	const advanceSpend = tx('a', '2026-09-20', -20, 'CINEMA', 'loisirs');
	const { effect, totals } = budgetOf([advanceSpend, cardSpend, transfer], [advance, part()], credits, RATIO, '2026-10');
	assert.ok(effect.excluded.has('vir4'));
	const oct = effect.lines.filter((l) => l.booking_date === '2026-10-03').map((l) => [l.virtual_category, l.transaction_amount.amount]);
	assert.deepEqual(oct, [['loisirs', '20.00'], ['revenus', '10.00']]);
	assert.equal(totals.byCategory.get('loisirs'), -20, 'the old claim is netted in the month of the refund, as before');
	assert.equal(totals.income, 10, 'what the transfer brings beyond the claims stays income');
});

test('« On est quittes » : ce qui reste devient ma dépense, les lignes suivent', () => {
	const cash = tx('cash3', '2026-10-02', 10, 'Léa', 'alimentation', 'cash');
	const closedPart = part({ mode: 'liquide', closed: true, paid: [{ key: 'cash3', date: '2026-10-02', amount: 10, cash: true }] });
	const sept = budgetOf([cardSpend, cash], [closedPart], [], RATIO, '2026-09');
	assert.equal(sept.statuses[0]!.state, 'closed');
	assert.equal(sept.totals.byCategory.get('alimentation'), 70);
	assert.match(sept.effect.lines[0]!.note!, /On est quittes/);
	const unpaid = budgetOf([voucherCredit, voucherSpend], [resale({ closed: true })]);
	assert.deepEqual(unpaid.effect.lines.map((l) => [l.virtual_category, l.transaction_amount.amount]), [['revenus', '29.70'], ['loisirs', '36.30']]);
	assert.equal(unpaid.totals.byCategory.get('loisirs'), 36.3);
	assert.equal(unpaid.totals.income, 270.3);
});

test('revente partielle : la part gardée reste une dépense, la décote porte sur la part vendue', () => {
	const claim = resale({ expected: 8, sold: 6, share: 3.3 });
	const { effect, statuses } = budgetOf([tx('v', '2026-10-05', -8, 'Livres', 'loisirs', 'portage')], [claim]);
	assert.deepEqual(effect.lines.map((l) => [l.credit_debit_indicator, l.transaction_amount.amount, l.virtual_category]), [['DBIT', '2.00', 'loisirs'], ['DBIT', '2.70', 'revenus']]);
	const view = resaleView(statuses[0]!, RATIO);
	assert.equal(view.amount, 6);
	assert.equal(view.kept, 2);
	assert.equal(Math.round(view.rate * 100), 55);
	assert.equal(view.cost, Math.round(6 * RATIO.beforeTax * 100) / 100);
});

test('revente partielle : relue telle quelle, une vente totale ne garde pas de part', () => {
	assert.equal(readClaim(resale({ expected: 8, sold: 6, share: 3.3 })).sold, 6);
	assert.equal(readClaim(resale({ expected: 8, sold: 8, share: 4.4 })).sold, undefined);
	assert.equal(readClaim({ ...part(), sold: 6 }).sold, undefined);
});

test('reserveAsSalary: the reserve as net taxable income, at the charges of the newest payslip', () => {
	assert.equal(reserveAsSalary(OCTOBER), null, 'pas de réserve');
	const withReserve: PortageData = { ...OCTOBER, compte: { ...OCTOBER.compte!, mois: OCTOBER.compte!.mois.map((m) => ({ ...m, reserveDisponible: 3000 })) } };
	const r = reserveAsSalary(withReserve)!;
	assert.equal(r.cost, 6000);
	assert.equal(r.month, '2026-10');
	assert.equal(r.taxable, Math.round((6000 * 4000) / (6000 + 3200 + TR.partPatronale)), 'net imposable de la fiche ÷ (brut + charges patronales)');
	assert.equal(reserveAsSalary({ ...withReserve, paies: [] }), null, 'aucune fiche de paie : pas de conversion');
});
