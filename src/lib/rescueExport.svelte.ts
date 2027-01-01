import { budgetState } from './budget.svelte';
import { CATEGORIES, categorize, getCategory } from './categories';
import { isExpenseCategory } from './flow';
import { livingWorkbook, type LivingOp } from './livingWorkbook';
import { signedAmount } from './data';
import { LOCAL_HEADERS } from './localApi';
import { portageState } from './portage.svelte';
import { rulesState } from './rules.svelte';
import { getMerchantCategoryMap, getTransactions } from './store.svelte';
import { subcategorize } from './subcategories';
import { getSubcategory } from './subDict';
import { getBudgetTransactions } from './transfers.svelte';
import { careDayOf, type AmeliPayment } from './ameli';
import type { CategoryId, Transaction } from './types';
import { buildCsv, buildXlsx, type Cell } from './xlsxWrite';

/**
 * « Classeur vivant » (#289, #304): everything readable WITHOUT the app, in one Excel file made of
 * formulas (livingWorkbook.ts: dashboard, months, simulator over every operation, payslips, expense
 * reports, health payments) and the operations as a CSV for French Excel. Plain text: kept where
 * the user chooses.
 */

/** Every bank operation (« Au budget » = what the app counts) plus the budget-only entries (portage, cash, shares). */
function livingOps(): LivingOp[] {
	const overrides = budgetState.overrides;
	const rules = rulesState.rules;
	const mm = getMerchantCategoryMap();
	const bank = getTransactions();
	const budget = getBudgetTransactions();
	const counted = new Set<Transaction>(budget);
	const inBank = new Set<Transaction>(bank);
	const row = (t: Transaction, inBudget: boolean): LivingOp => {
		const sub = subcategorize(t, overrides, rules, mm);
		return {
			date: t.booking_date || null,
			valueDate: t.value_date || null,
			label: t.remittance_information.join(' ').replace(/\s+/g, ' ').trim(),
			amount: signedAmount(t),
			category: getCategory(categorize(t, overrides, rules, mm)).label,
			subcategory: sub ? (getSubcategory(sub)?.label ?? sub) : null,
			account: t.account ?? null,
			source: t.source ?? null,
			note: t.note ?? null,
			checked: !!t.checked,
			budget: inBudget
		};
	};
	return [...bank.map((t) => row(t, counted.has(t))), ...budget.filter((t) => !inBank.has(t)).map((t) => row(t, true))];
}

function operationRows(ops: LivingOp[]): Cell[][] {
	const rows: Cell[][] = [['Date', 'Date de valeur', 'Libellé', 'Montant', 'Catégorie', 'Sous-catégorie', 'Compte', 'Source', 'Note', 'Pointée', 'Au budget']];
	const sorted = [...ops].sort((a, b) => (b.date || '9999').localeCompare(a.date || '9999'));
	for (const o of sorted) rows.push([o.date ? { day: o.date } : 'en attente', o.valueDate ? { day: o.valueDate } : null, o.label, { eur: o.amount }, o.category, o.subcategory, o.account, o.source, o.note, o.checked ? 'oui' : null, o.budget ? 'oui' : 'non']);
	return rows;
}

function payslipRows(): Cell[][] {
	const rows: Cell[][] = [['Mois', 'Brut', 'Net avant impôt', 'Impôt (PAS)', 'Taux PAS (%)', 'Remboursement de frais', 'Net payé', 'Payé le']];
	for (const p of [...portageState.data.paies].sort((a, b) => b.mois.localeCompare(a.mois))) {
		rows.push([p.mois, p.brut !== undefined ? { eur: p.brut } : null, p.netAvantImpot !== undefined ? { eur: p.netAvantImpot } : null, p.pas ? { eur: p.pas.montant } : null, p.pas?.taux ?? null, { eur: p.rembFrais }, { eur: p.netPaye }, p.datePaiement ? { day: p.datePaiement } : null]);
	}
	return rows;
}

function expenseRows(): Cell[][] {
	const rows: Cell[][] = [['Note', 'Mois des frais', 'Date', 'Nature', 'Montant', 'Devise', 'Commentaire']];
	for (const n of [...portageState.data.notes].sort((a, b) => b.mois.localeCompare(a.mois))) {
		for (const l of n.lignes) rows.push([n.numero, n.mois, { day: l.date }, l.nature, { eur: l.montant }, l.devise ? `${l.devise.montant} ${l.devise.code}` : null, l.commentaire ?? null]);
	}
	return rows;
}

async function healthRows(): Promise<Cell[][] | null> {
	const res = await fetch('/__ameli/payments', { headers: LOCAL_HEADERS, cache: 'no-store' }).catch(() => null);
	const body = res?.ok ? ((await res.json().catch(() => null)) as { payments?: AmeliPayment[] } | null) : null;
	if (!body?.payments?.length) return null;
	const rows: Cell[][] = [['Payé le', 'Soin du', 'Paiement', 'Payé à', 'Montant', 'Versé sur ton compte', 'Actes']];
	for (const p of body.payments) rows.push([{ day: p.date }, careDayOf(p) ? { day: careDayOf(p)! } : null, p.label, p.payee ?? null, { eur: p.amount }, p.toInsured ? 'oui' : 'non', p.acts.map((a) => `${a.nature} ${a.refunded.toFixed(2)} €`).join(' · ')]);
	return rows;
}

export async function rescueWorkbook(now = new Date()) {
	const health = await healthRows();
	const budgets: Record<string, number> = {};
	for (const [id, amount] of Object.entries(budgetState.budgets)) if (amount && amount > 0) budgets[getCategory(id as CategoryId).label] = amount;
	return livingWorkbook({
		now,
		ops: livingOps(),
		expenseCategories: CATEGORIES.filter((c) => isExpenseCategory(c.id)).map((c) => c.label),
		budgets,
		incomeLabel: getCategory('revenus').label,
		transferLabel: getCategory('epargne').label,
		payslips: payslipRows(),
		expenses: expenseRows(),
		health
	});
}

function download(bytes: Uint8Array | string, name: string, type: string): void {
	const a = document.createElement('a');
	a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
	a.download = name;
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Downloads the Excel workbook; its number of operations. */
export async function downloadRescueWorkbook(): Promise<number> {
	const { sheets, names } = await rescueWorkbook();
	download(buildXlsx(sheets, { names, recalc: true }), `budget-classeur-${new Date().toISOString().slice(0, 10)}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
	return sheets.find((s) => s.name === 'Opérations')!.rows.length - 1;
}

/** Downloads every operation as a CSV for French Excel; its number of operations. */
export function downloadOperationsCsv(): number {
	const rows = operationRows(livingOps());
	download(buildCsv(rows), `budget-operations-${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv;charset=utf-8');
	return rows.length - 1;
}
