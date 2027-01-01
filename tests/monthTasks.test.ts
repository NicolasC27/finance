import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthsBeforeSettlement, monthTasks, proPurchases, teleworkDeclared, teleworkPreset } from '../src/lib/monthTasks';
import type { MatchedLine } from '../src/lib/portage';
import type { Transaction } from '../src/lib/types';
import { txKey } from '../src/lib/categories';

const tx = (date: string, label: string, amount: number): Transaction => ({ transaction_amount: { amount: String(amount), currency: 'EUR' }, booking_date: date, value_date: date, remittance_information: [label], credit_debit_indicator: 'DBIT' });
const line = (id: string, t: Transaction): MatchedLine => ({ ligne: { id, n: 1, date: t.booking_date, nature: 'Logiciel', type: '', montant: 1 }, etat: 'rapprochee', tx: t, candidats: [] });

test('pro purchases: merchants mostly declared, recent, not matched, not ignored', () => {
	const ide1 = tx('2026-09-18', 'PAIEMENT CB 1809 PARIS JETBRAINS', 40);
	const ide2 = tx('2026-10-18', 'PAIEMENT CB 1810 PARIS JETBRAINS', 40);
	const shop1 = tx('2026-09-22', 'PAIEMENT CB 2209 AMAZON EU SARL', 36);
	const shopMine = [1, 2, 3].map((d) => tx(`2026-10-0${d}`, `PAIEMENT CB 0${d}10 AMAZON EU SARL`, 10 + d));
	const old = tx('2026-07-01', 'PAIEMENT CB 0107 PARIS JETBRAINS', 40);
	const matches = new Map([['NDF-1', [line('a', ide1), line('b', shop1), line('c', old)]]]);
	const all = [ide1, ide2, shop1, ...shopMine, old];
	assert.deepEqual(proPurchases(all, matches, new Set(), '2026-11-05').map((t) => t.booking_date), ['2026-10-18']);
	assert.equal(proPurchases(all, matches, new Set([txKey(ide2)]), '2026-11-05').length, 0);
});

test('remote work: declared when a line of that nature is dated in the month; preset from the recurring lines', () => {
	const l = (date: string, nature: string) => ({ id: date, n: 1, date, nature, type: '', montant: 20 });
	const notes = [
		{ numero: 'a', mois: '2026-09', total: 20, lignes: [l('2026-09-01', 'Télétravail')] },
		{ numero: 'b', mois: '2026-10', total: 20, lignes: [l('2026-10-01', 'Télétravail')] }
	];
	assert.equal(teleworkDeclared(notes, '2026-10'), true);
	assert.equal(teleworkDeclared(notes, '2026-11'), false);
	assert.equal(teleworkPreset(notes)?.nature, 'Télétravail');
	assert.equal(teleworkPreset([]), null);
	assert.equal(teleworkDeclared(notes, '2026-11', [{ date: '2026-11-02', nature: 'Télétravail' }]), true);
});

test('tasks of the month from every source, none when all is done', () => {
	const base = { today: '2026-11-05', portage: true, imports: [], confirm: [], luccaCreated: [], telework: { preset: true, declared: true }, pro: 0, ameli: { active: false }, cloud: null, luccaUrl: 'L', ameliUrl: 'A' };
	assert.deepEqual(monthTasks(base), []);
	const all = monthTasks({ ...base, imports: [{ month: '2026-10', payslip: true }], confirm: [{ id: 'note-NDF-1', month: '2026-09', count: 1 }, { id: 'note-lucca:9', month: '2026-09', count: 2 }], luccaCreated: [{ id: 'lucca:9', month: '2026-10' }], telework: { preset: true, declared: false }, pro: 2, ameli: { active: true, readAt: '2026-09-01T10:00:00Z' }, cloud: { target: 'gdrive:Budget', lastAt: '2026-11-01T10:00:00Z', error: '', folderAt: Date.parse('2026-11-04T10:00:00Z') } });
	assert.deepEqual(all.map((t) => t.id), ['import-2026-10', 'confirm-note-NDF-1', 'confirm-note-lucca:9', 'lucca-lucca:9', 'telework-2026-11', 'pro-2026-11', 'ameli-2026-11', 'cloud-2026-11']);
	assert.equal(all.find((t) => t.id === 'telework-2026-11')!.action.kind, 'telework');
	assert.match(all[0]!.label, /octobre 2026/);
	assert.deepEqual(monthTasks({ ...base, cloud: { target: 'gdrive:Budget', lastAt: '2026-11-01T10:00:00Z', error: '', folderAt: Date.parse('2026-11-01T09:00:00Z') } }), []);
});

test('month tasks: Krak statements to import (#310)', async () => {
	const { krakMissing, monthTasks } = await import('../src/lib/monthTasks');
	assert.deepEqual(krakMissing(['2026-08', '2026-09'], '2026-11-06'), ['2026-10']);
	assert.deepEqual(krakMissing(['2026-10'], '2026-11-06'), []);
	assert.deepEqual(krakMissing(['2026-01'], '2026-11-06'), ['2026-08', '2026-09', '2026-10']);
	assert.deepEqual(krakMissing([], '2026-11-06'), []);
	const tasks = monthTasks({ today: '2026-11-06', portage: false, imports: [], confirm: [], luccaCreated: [], telework: null, pro: 0, ameli: { active: false }, cloud: null, luccaUrl: 'L', ameliUrl: 'A', krak: { months: ['2026-09'] } });
	assert.deepEqual(tasks.map((t) => [t.id, t.label, t.action.kind]), [['krak-2026-10', 'Importer le relevé Krak de octobre 2026', 'import']]);
});

test('tax settlement: monthly amount until September, nothing for a refund or once it has begun', () => {
	const base = { today: '2026-11-08', portage: false, imports: [], confirm: [], luccaCreated: [], telework: null, pro: 0, ameli: { active: false }, cloud: null, luccaUrl: '', ameliUrl: '' };
	const format = (n: number) => `${n} €`;
	assert.equal(monthsBeforeSettlement('2026-11-08', 2026), 10);
	assert.equal(monthsBeforeSettlement('2027-08-30', 2026), 1);
	assert.equal(monthsBeforeSettlement('2027-09-01', 2026), 0);
	const [task] = monthTasks({ ...base, taxDue: { amount: 1589, year: 2026, saved: 0, format } });
	assert.equal(task!.label, 'Mettre 159 € de côté pour l’impôt');
	assert.equal(task!.detail, '1589 € à payer en septembre 2027, sur 10 mois');
	assert.deepEqual(task!.action, { kind: 'go', href: '/impot' });
	assert.equal(task!.auto, false);
	assert.deepEqual(monthTasks({ ...base, taxDue: { amount: -318, year: 2026, saved: 0, format } }), []);
	assert.deepEqual(monthTasks({ ...base, today: '2027-09-02', taxDue: { amount: 1589, year: 2026, saved: 0, format } }), []);
});

test('tax settlement: what is already set aside lowers the next months', () => {
	const base = { today: '2026-12-02', portage: false, imports: [], confirm: [], luccaCreated: [], telework: null, pro: 0, ameli: { active: false }, cloud: null, luccaUrl: '', ameliUrl: '' };
	const format = (n: number) => `${n} €`;
	const [task] = monthTasks({ ...base, taxDue: { amount: 1589, year: 2026, saved: 159, format } });
	assert.equal(task!.label, 'Mettre 159 € de côté pour l’impôt');
	assert.equal(task!.detail, '1589 € à payer en septembre 2027, 159 € déjà de côté, sur 9 mois');
	assert.deepEqual(task!.setAside, { amount: 159, year: 2026 });
	assert.deepEqual(monthTasks({ ...base, taxDue: { amount: 1589, year: 2026, saved: 1589, format } }), []);
});
