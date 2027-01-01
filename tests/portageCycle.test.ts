import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Transaction } from '../src/lib/types';
import { txKey } from '../src/lib/categories';
import { deductionSign, emptyPortage, matchAllReports, mergePortageDocument, monthSetAside, netSalary, purchaseDateFromLabel, salaryTransfer, reserveTotal, yearAlert, type ActivityStatement, type PortageData, type PortageYearTax } from '../src/lib/portage';
import { bankDate, bankDelay, cycleMonth, cycleMonths, expectedPayDate, nextTransfer, pendingPayslips, portageCycle, portageTodos, receivedFor } from '../src/lib/portageCycle';

/** « Le cycle du mois », the reserve kept across statements and the net salary without refunds (fake figures). */

const tx = (date: string, amount: number, label: string, source?: Transaction['source']): Transaction => ({
	transaction_amount: { amount: Math.abs(amount).toFixed(2), currency: 'EUR' },
	booking_date: date,
	value_date: date,
	remittance_information: [label],
	credit_debit_indicator: amount >= 0 ? 'CRDT' : 'DBIT',
	...(source ? { source } : {})
});

const STATEMENT: ActivityStatement = {
	periode: '2026-09',
	attenteClient: 6000,
	delaiPaiement: '45 jours fin de mois',
	mois: [
		{ mois: '2026-08', jours: 18, ca: 9000, fraisGestion: -540, reserve: -360, provision: -45, reserveDisponible: 405 },
		{ mois: '2026-09', jours: 12, ca: 6000, fraisGestion: -360, reserve: -240, provision: -30, reserveDisponible: 270 }
	]
};

const DATA: PortageData = {
	...emptyPortage(),
	compte: STATEMENT,
	paies: [
		{ mois: '2026-08', rembFrais: 0, netPaye: 3000, datePaiement: '2026-08-29' },
		{ mois: '2026-09', rembFrais: 50, netPaye: 2550, datePaiement: '2026-09-29' }
	],
	notes: [
		{ numero: 'N1', mois: '2026-08', total: 50, lignes: [{ id: 'N1-1', n: 1, date: '2026-08-10', nature: 'Logiciel', type: 'Frais', montant: 50 }] },
		{ numero: 'N2', mois: '2026-09', total: 30, lignes: [{ id: 'N2-1', n: 1, date: '2026-09-12', nature: 'Fournitures', type: 'Frais', montant: 30 }] }
	]
};

const BANK: Transaction[] = [
	tx('2026-08-29', 3000, 'VIR INFOPORTAGE SALAIRE'),
	tx('2026-08-11', -50, 'PAIEMENT CB 1008 PARIS LOGICIEL'),
	tx('2026-09-14', -31.5, 'PAIEMENT CB 1209 PARIS FOURNITURES'),
	tx('2026-09-29', 2550, 'VIR INFOPORTAGE SALAIRE'),
	tx('2026-10-20', -12, 'PAIEMENT CB 1910 PARIS CAFE')
];

const matches = (d: PortageData, bank: Transaction[]) => matchAllReports(d, bank, txKey);
const status = (d: PortageData, bank: Transaction[], month: string, today: string) => Object.fromEntries(portageCycle(d, bank, matches(d, bank), month, today).stations.map((s) => [s.id, s.status]));

test('reserve: line 40 when the statement gives it, else reserve + provision with their direction; a credited provision lowers it', () => {
	assert.deepEqual(monthSetAside(STATEMENT.mois[0]!), { reserve: 360, provision: 45, total: 405 });
	assert.deepEqual(monthSetAside({ mois: '2026-10', fraisGestion: -100, reserve: -80, provision: 12 }), { reserve: 80, provision: -12, total: 68 });
	assert.deepEqual(monthSetAside({ mois: '2026-10', fraisGestion: 100, reserve: 80 }), { reserve: 80, provision: 0, total: 80 }, 'a statement written with positive deductions');
	assert.deepEqual(reserveTotal(STATEMENT), { total: 675, reserve: 600, provision: 75, asOf: '2026-09-30' });
	assert.deepEqual(reserveTotal(undefined), { total: 0, reserve: 0, provision: 0, asOf: null });
});

test('statements: a new year keeps the months of the year before, a newer statement wins on shared months, an older one only adds', () => {
	const january: ActivityStatement = { periode: '2027-01', attenteClient: 8000, mois: [{ mois: '2027-01', jours: 16, ca: 8000, fraisGestion: -480, reserve: -320, reserveDisponible: 320 }] };
	const after = mergePortageDocument(DATA, { type: 'compte', v: january }).data;
	assert.deepEqual(after.compte!.mois.map((m) => m.mois), ['2026-08', '2026-09', '2027-01']);
	assert.equal(after.compte!.periode, '2027-01');
	assert.equal(after.compte!.attenteClient, 8000);
	assert.equal(reserveTotal(after.compte).total, 995);
	const fixed = mergePortageDocument(after, { type: 'compte', v: { ...STATEMENT, periode: '2026-12', mois: [{ ...STATEMENT.mois[1]!, reserveDisponible: 300 }] } });
	assert.equal(fixed.data.compte!.periode, '2027-01', 'the header stays the newest');
	assert.equal(fixed.data.compte!.mois.find((m) => m.mois === '2026-09')!.reserveDisponible, 270, 'an older statement never overwrites a newer month');
	assert.match(fixed.resume, /rien de nouveau/);
	const older = mergePortageDocument(after, { type: 'compte', v: { periode: '2026-07', mois: [{ mois: '2026-07', jours: 10, ca: 5000 }] } });
	assert.deepEqual(older.data.compte!.mois.map((m) => m.mois), ['2026-07', '2026-08', '2026-09', '2027-01']);
	assert.match(older.resume, /1 mois ajouté/);
});

test('net salary leaves the refunded expenses out', () => {
	assert.equal(netSalary(undefined, DATA.paies[1]), 2500);
	assert.equal(netSalary({ mois: '2026-09', netApresImpot: 2550, rembFrais: -50 }, undefined), 2500);
	assert.equal(netSalary(undefined, undefined), undefined);
});

test('reserve: the direction comes from an always-deducted line, never from the reserve itself', () => {
	assert.equal(deductionSign({ mois: '2026-10', reserve: 80 }), -1, 'a give-back month without management fee stays a give-back');
	assert.deepEqual(monthSetAside({ mois: '2026-10', reserve: 80, provision: -10 }), { reserve: -80, provision: 10, total: -70 });
	assert.equal(deductionSign({ mois: '2026-10', reserve: -80, chargesPatronales: 900 }), 1, 'a statement written with positive deductions');
	assert.equal(deductionSign({ mois: '2026-10', fraisGestion: 0, chargesActivite: -40, reserve: 80 }), -1);
});

test('payment day and bank freshness: same gap to the month end as the last payslip; typed and computed entries do not count', () => {
	assert.equal(expectedPayDate(DATA, '2026-10'), '2026-10-30');
	assert.equal(expectedPayDate({ ...DATA, paies: [] }, '2026-10'), '2026-10-31');
	assert.equal(bankDate([...BANK, tx('2026-11-02', -5, 'SAISIE', 'manual'), tx('2026-11-03', -5, 'REPAS', 'portage')]), '2026-10-20');
});

test('cycle: a finished month without documents asks for them; the month before shows the invoice waiting and the expense to confirm', () => {
	assert.equal(cycleMonth(DATA, '2026-11-02'), '2026-10');
	assert.deepEqual(cycleMonths(DATA, '2026-11-02'), ['2026-08', '2026-09', '2026-10']);
	assert.deepEqual(status(DATA, BANK, '2026-10', '2026-11-02'), { jours: 'todo', paie: 'todo', virement: 'waiting', frais: 'none' });
	assert.deepEqual(status(DATA, BANK, '2026-10', '2026-10-15'), { jours: 'waiting', paie: 'waiting', virement: 'waiting', frais: 'none' }, 'mid-month: nothing to do yet');
	assert.deepEqual(status(DATA, BANK, '2026-09', '2026-11-02'), { jours: 'done', paie: 'done', virement: 'done', frais: 'todo' });
	const sept = portageCycle(DATA, BANK, matches(DATA, BANK), '2026-09', '2026-11-02').stations;
	assert.equal(sept.find((s) => s.id === 'paie')!.amount, 2500);
	assert.deepEqual(sept.find((s) => s.id === 'frais'), { id: 'frais', status: 'todo', count: 1, numero: 'N2', amount: 30 });
	assert.deepEqual(status(DATA, BANK, '2026-08', '2026-11-02'), { jours: 'done', paie: 'done', virement: 'done', frais: 'done' });
	assert.equal(cycleMonth(DATA, '2027-03-10'), '2026-09', 'no payslip for three months: the contract stopped');
});

test('cycle: a salary on the bank statement before its payslip is received, and the payslip becomes the thing to do', () => {
	const bank = [...BANK, tx('2026-10-30', 2700, 'VIR INFOPORTAGE SALAIRE')];
	assert.equal(receivedFor(DATA, bank, '2026-10')?.booking_date, '2026-10-30');
	assert.equal(receivedFor(DATA, bank, '2026-09')?.booking_date, '2026-09-29');
	assert.deepEqual(status(DATA, bank, '2026-10', '2026-10-31'), { jours: 'waiting', paie: 'todo', virement: 'done', frais: 'none' });
});

test('to-dos: missing documents first, then lines to confirm, then a salary the fresh bank statement should show; three at most', () => {
	const todos = portageTodos(DATA, BANK, matches(DATA, BANK), '2026-11-02');
	assert.deepEqual(
		todos.map((t) => [t.kind, t.month]),
		[
			['import', '2026-10'],
			['confirm', '2026-09']
		]
	);
	assert.deepEqual(todos[0]!.action, { kind: 'import' });
	assert.deepEqual(todos[1]!.action, { kind: 'note', numero: 'N2' });
	const noTransfer = BANK.filter((t) => t.booking_date !== '2026-09-29');
	assert.deepEqual(
		portageTodos(DATA, noTransfer, matches(DATA, noTransfer), '2026-10-10').map((t) => [t.kind, t.month]),
		[
			['confirm', '2026-09'],
			['transfer', '2026-09']
		]
	);
	assert.equal(portageTodos(DATA, noTransfer, matches(DATA, noTransfer), '2026-10-10', 1).length, 1);
});

test('next transfer: a payslip not received yet with its amount, else the next month on an estimated day with the expenses it pays back', () => {
	const noTransfer = BANK.filter((t) => t.booking_date !== '2026-09-29');
	assert.deepEqual(nextTransfer(DATA, noTransfer, '2026-09-25'), { month: '2026-09', date: '2026-09-29', estimated: false, amount: 2550, frais: 50, late: false });
	assert.deepEqual(nextTransfer(DATA, BANK, '2026-10-05'), { month: '2026-10', date: '2026-10-30', estimated: true, frais: 30, late: false });
	assert.equal(nextTransfer(DATA, [...BANK, tx('2026-11-01', -3, 'CB')], '2026-11-02')!.late, false, 'two days past the day: the transfer may still be on its way');
	assert.equal(nextTransfer(DATA, [...BANK, tx('2026-11-03', -3, 'CB')], '2026-11-04')!.late, true, 'the bank statement goes three days past the day');
	assert.equal(nextTransfer({ ...DATA, paies: [] }, BANK, '2026-10-05'), null);
});

test('next transfer: an old payslip never matched on the bank statement pins neither the next transfer nor a to-do', () => {
	const old = { ...DATA, paies: [{ mois: '2026-06', rembFrais: 0, netPaye: 2800, datePaiement: '2026-06-29' }, ...DATA.paies] };
	assert.deepEqual(nextTransfer(old, BANK, '2026-10-05'), nextTransfer(DATA, BANK, '2026-10-05'));
	assert.ok(!portageTodos(old, BANK, matches(old, BANK), '2026-10-05').some((t) => t.kind === 'transfer'));
	assert.deepEqual(pendingPayslips(old, BANK), []);
	const noTransfer = BANK.filter((t) => !/INFOPORTAGE/.test(t.remittance_information[0]!));
	assert.deepEqual(pendingPayslips(old, noTransfer).map((p) => p.mois), ['2026-09'], 'none matched: the latest payslip alone');
	assert.equal(nextTransfer(old, noTransfer, '2026-10-05')!.month, '2026-09');
});

test('the year estimate names the months without payslip « estimé »', () => {
	const y: PortageYearTax = {
		year: 2026,
		tax: 3000,
		withheldSoFar: 1500,
		withheldToCome: 900,
		balance: 600,
		instalments: 4,
		rateToAvoid: 12.3,
		portageRate: 9,
		income: { before: 10000, benefits: 0, portage: 8000, estimated: 2000, projected: 4000, partner: 0, other: 0 },
		estimatedMonths: 1,
		withheldEstimated: 150,
		projectedMonths: 2,
		otherTax: 0,
		household: { couple: false, children: 0 },
		stoppedAt: null,
		exactRules: true
	};
	assert.match(yearAlert(y, 7.5, 0).detail, /portage 14\s000 € dont 1 mois estimé \(sans fiche de paie\) et 2 mois projetés/);
});

test('salary: the bank pays a few days after the payslip date, and a small perk transfer from the umbrella company is not the salary', () => {
	const late: Transaction[] = [
		tx('2026-09-03', 3000, 'VIR INFOPORTAGE SALAIRE'),
		tx('2026-10-04', 2550, 'VIR INFOPORTAGE SALAIRE'),
		tx('2026-10-22', 107, 'VIR INST WAWASHI AVANTAGES WAWASHI INFOPORTAGE'),
		tx('2026-11-03', -12, 'PAIEMENT CB 0211 PARIS CAFE')
	];
	assert.equal(bankDelay(DATA, late), 5);
	assert.equal(bankDelay(DATA, BANK), 0);
	assert.equal(expectedPayDate(DATA, '2026-10', late), '2026-11-04');
	assert.equal(receivedFor(DATA, late, '2026-10'), undefined);
	assert.deepEqual(nextTransfer(DATA, late, '2026-11-03'), { month: '2026-10', date: '2026-11-04', estimated: true, frais: 30, late: false });
	assert.equal(status(DATA, late, '2026-10', '2026-11-03').virement, 'waiting');
	const arrived = [...late, tx('2026-11-04', 2700, 'VIR INFOPORTAGE SALAIRE')];
	assert.equal(receivedFor(DATA, arrived, '2026-10')?.booking_date, '2026-11-04');
});

test('review 2026-11-03: one credit pays one payslip (the closest), card digits are no purchase date, a hand-picked purchase is never matched elsewhere', () => {
	const same: PortageData = { ...DATA, paies: [{ mois: '2026-09', rembFrais: 0, netPaye: 3000, datePaiement: '2026-09-30' }, { mois: '2026-10', rembFrais: 0, netPaye: 3000, datePaiement: '2026-10-31' }] };
	const bank = [tx('2026-10-03', 3000, 'VIR INFOPORTAGE SALAIRE')];
	assert.equal(salaryTransfer(same.paies[0]!, bank, same.paies)?.booking_date, '2026-10-03');
	assert.equal(salaryTransfer(same.paies[1]!, bank, same.paies), undefined);
	assert.equal(purchaseDateFromLabel(tx('2026-10-05', -9, 'PAIEMENT CB 4973 PARIS')), '2026-10-05');
	assert.equal(purchaseDateFromLabel(tx('2026-10-05', -9, 'PAIEMENT CB 0310 PARIS')), '2026-10-03');
	const buy = tx('2026-09-12', -30, 'PAIEMENT CB 1209 PARIS FOURNITURES');
	const both: PortageData = {
		...DATA,
		notes: [
			{ numero: 'A', mois: '2026-08', total: 30, lignes: [{ id: 'A-1', n: 1, date: '2026-09-12', nature: 'Fournitures', type: 'Frais', montant: 30 }] },
			{ numero: 'B', mois: '2026-09', total: 30, lignes: [{ id: 'B-1', n: 1, date: '2026-09-12', nature: 'Fournitures', type: 'Frais', montant: 30 }] }
		],
		choix: { 'B-1': txKey(buy) }
	};
	const m = matches(both, [buy]);
	assert.equal(m.get('A')![0]!.etat, 'introuvable');
	assert.equal(m.get('B')![0]!.etat, 'rapprochee');
});
