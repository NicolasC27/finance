/**
 * Portage salarial (`budget:portage`): reactive store. Imported documents (activity account,
 * payslips, expense reports), matching choices, culture vouchers; computed entries for the budget
 * (src/lib/portage.ts), added to getBudgetTransactions().
 */

import { cleanField, validAdherent, type Adherent, type AdherentText } from './biav';
import type { CategoryId } from './types';
import { persistJson } from './storage';
import { undoable } from './undo.svelte';
import { categorize, txKey } from './categories';
import { budgetState } from './budget.svelte';
import { getMerchantCategoryMap, getTransactions } from './store.svelte';
import { mergeSwile, type SwileOperation, type SwileWallet } from './swile';
import { mergeOrders, type SwileOrder } from './swileOrders';
import { deductibleNoted, FUNDS, pendingPays, type PlanPayment } from './savingsPlan';
import type { WawashiClaim, WawashiWithdrawal } from './wawashi';
import { mergeLuccaReports, type LuccaClaim, type LuccaItem } from './lucca';
import { salaryPerCost, taxAlerts, pendingMoney, portageEntries, mergePortageDocument, isKnownDocument, readPortageDocument, emptyPortage, portageTaxProvisions, matchAllReports, lastTarget, lastWithholding, voucherCostRatio, type VoucherCostRatio, type PortageYears, type ExpenseLine, type ExpenseReport, type PortageData, type TaxSetting, SWILE_DAILY_CAP } from './portage';

export const PORTAGE_KEY = 'budget:portage';

const canStore = typeof localStorage !== 'undefined';

function load(): PortageData {
	if (!canStore) return emptyPortage();
	try {
		const p = JSON.parse(localStorage.getItem(PORTAGE_KEY) ?? 'null') as Partial<PortageData> | null;
		if (!p || typeof p !== 'object') return emptyPortage();
		const tax: TaxSetting = {
			...(typeof p.impot?.provision === 'boolean' ? { provision: p.impot.provision } : {}),
			...(typeof p.impot?.taux === 'number' && Number.isFinite(p.impot.taux) ? { taux: p.impot.taux } : {})
		};
		return {
			...(p.compte ? { compte: p.compte } : {}),
			...(Object.keys(tax).length ? { impot: tax } : {}),
			paies: Array.isArray(p.paies) ? p.paies : [],
			notes: Array.isArray(p.notes) ? p.notes : [],
			choix: p.choix && typeof p.choix === 'object' ? p.choix : {},
			cheques: {
				credits: Array.isArray(p.cheques?.credits) ? p.cheques.credits : [],
				depenses: Array.isArray(p.cheques?.depenses) ? p.cheques.depenses : []
			},
			swile: Array.isArray(p.swile) ? p.swile : [],
			...(typeof p.swilePlafond === 'number' && p.swilePlafond > 0 ? { swilePlafond: p.swilePlafond } : {}),
			...(Array.isArray(p.swileOrders) ? { swileOrders: p.swileOrders.filter((o) => o && typeof o.id === 'string' && typeof o.date === 'string' && Array.isArray(o.lines) && Array.isArray(o.documents)) } : {}),
			...(p.swileSync && typeof p.swileSync.from === 'string' && typeof p.swileSync.at === 'string' && Array.isArray(p.swileSync.wallets) ? { swileSync: p.swileSync } : {}),
			...(typeof p.luccaAt === 'string' ? { luccaAt: p.luccaAt } : {}),
			...(p.wawashi && typeof p.wawashi.at === 'string' && Array.isArray(p.wawashi.claims) && Array.isArray(p.wawashi.withdrawals) ? { wawashi: p.wawashi } : {}),
			...(Array.isArray(p.cartesUtilisees) ? { cartesUtilisees: p.cartesUtilisees.filter((n): n is string => typeof n === 'string') } : {}),
			...(Array.isArray(p.epargne) ? { epargne: p.epargne.filter((x) => x && typeof x.id === 'string' && typeof x.date === 'string' && (x.plan === 'pei' || x.plan === 'pereco') && typeof x.match === 'number' && typeof x.voluntary === 'number') } : {}),
			...(p.epargneFonds && typeof p.epargneFonds === 'object' ? { epargneFonds: Object.fromEntries((['pei', 'pereco'] as const).filter((k) => FUNDS.some((f) => f.id === p.epargneFonds![k])).map((k) => [k, p.epargneFonds![k]])) } : {}),
			...(typeof p.epargneLimite === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.epargneLimite) ? { epargneLimite: p.epargneLimite } : {}),
			...(validAdherent(p.adherent) ? { adherent: validAdherent(p.adherent) } : {}),
			...(Array.isArray(p.fetched) ? { fetched: p.fetched.filter((n): n is string => typeof n === 'string') } : {})
		};
	} catch {
		return emptyPortage();
	}
}

export const portageState = $state({ data: load() });

undoable(PORTAGE_KEY, () => (portageState.data = load()));

function persist(): void {
	if (canStore) persistJson(PORTAGE_KEY, portageState.data);
}

const catOf = (tx: Parameters<typeof categorize>[0]): CategoryId => categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap());

/**
 * The Impôt page's estimate of each year with payslips, hooked in by incomeTax.svelte.ts when it
 * loads (App imports it at start): the alert and the automatic provision follow it when known.
 */
let yearsSource = $state.raw<(() => PortageYears) | null>(null);

export function setPortageYearsSource(source: () => PortageYears): void {
	yearsSource = source;
}

const years = $derived(yearsSource ? yearsSource() : null);

const entries = $derived(portageEntries(portageState.data, getTransactions(), txKey, catOf, years));
const matches = $derived(matchAllReports(portageState.data, getTransactions(), txKey));
const pending = $derived(pendingMoney(portageState.data, getTransactions()));
const provisions = $derived(portageTaxProvisions(portageState.data, years));
const target = $derived(lastTarget(portageState.data, years));
const alerts = $derived(taxAlerts(portageState.data.paies, { provisions, years }));
/** The estimate of the last payslip's year, the one the page shows. */
const yearTax = $derived.by(() => {
	const last = lastWithholding(portageState.data.paies);
	return last ? (years?.get(Number(last.mois.slice(0, 4))) ?? null) : null;
});

/** Alerts on the withholding tax: the year's estimate when known (with the last rate change), else rate change and rate too low for the salary. */
export function getTaxAlerts() {
	return alerts;
}

/** Tax set aside each month when the withheld rate is too low, or given back ('Impôts' in the budget). */
export function getPortageTaxProvisions() {
	return provisions;
}

/** Target rate of the provision and where it comes from (typed by hand, the year's average, the neutral rate of the last salary). */
export function getTarget() {
	return target;
}

/** The last payslip's year as the Impôt page estimates it, null when unknown. */
export function getPortageYearTax() {
	return yearTax;
}

/** Provision setting: `taux: null` = back to the automatic rate (the year's average, else the neutral rate). */
export function setTaxSetting(r: { provision?: boolean; taux?: number | null }): void {
	const tax: TaxSetting = { ...portageState.data.impot };
	if (r.provision !== undefined) tax.provision = r.provision;
	if (r.taux === null) delete tax.taux;
	else if (r.taux !== undefined) tax.taux = r.taux;
	portageState.data = { ...portageState.data, impot: tax };
	persist();
}

const voucherRatio = $derived(voucherCostRatio(portageState.data));

/** Net salary 1 € of culture voucher stands for (newest payslip with the charges), null when unknown. */
export function getVoucherCostRatio(): VoucherCostRatio | null {
	return voucherRatio;
}

/** Computed entries (meal vouchers, culture vouchers, expenses, tax provision): budget only, never the balances. */
export function getPortageEntries() {
	return entries;
}

export function getMatches() {
	return matches;
}

export function getPendingMoney() {
	return pending;
}

/** Expense report of a matched card purchase (operation detail). */
export function noteOfTx(key: string): { note: ExpenseReport; ligne: ExpenseLine } | undefined {
	for (const report of portageState.data.notes) {
		const r = matches.get(report.numero)?.find((x) => x.etat === 'rapprochee' && x.tx && txKey(x.tx) === key);
		if (r) return { note: report, ligne: r.ligne };
	}
	return undefined;
}

/** Imports InfoPortage PDFs (type recognised automatically); returns a summary per file. `onlyNew`: a document the tab already holds is left alone (portal fetch). */
export async function importPortagePdf(files: File[], onlyNew = false): Promise<string[]> {
	const { extractPdfPages } = await import('./pdfNatixis');
	const summaries: string[] = [];
	for (const f of files) {
		try {
			const doc = readPortageDocument(await extractPdfPages(await f.arrayBuffer()));
			if ('error' in doc) {
				summaries.push(`${f.name} : ${doc.error}`);
				continue;
			}
			if (onlyNew && isKnownDocument(portageState.data, doc)) {
				summaries.push(`${doc.type === 'paie' ? 'Fiche de paie' : doc.type === 'ndf' ? `Note de frais n° ${doc.v.numero}` : 'Compte d’activité'} : déjà là, gardée telle quelle`);
				continue;
			}
			const r = mergePortageDocument(portageState.data, doc);
			portageState.data = r.data;
			summaries.push(r.resume);
		} catch (e) {
			summaries.push(`${f.name} : lecture impossible (${e instanceof Error ? e.message : String(e)})`);
		}
	}
	persist();
	return summaries;
}

/** Documents fetched from the InfoPortage portal now imported: never imported again. */
export function markFetched(names: readonly string[]): void {
	if (!names.length) return;
	portageState.data = { ...portageState.data, fetched: [...new Set([...(portageState.data.fetched ?? []), ...names])].sort() };
	persist();
}

/** Manual choice for an expense line: operation key, 'aucune', 'indemnite'; null = automatic. */
export function chooseMatch(lineId: string, value: string | null): void {
	const choices = { ...portageState.data.choix };
	if (value === null) delete choices[lineId];
	else choices[lineId] = value;
	portageState.data = { ...portageState.data, choix: choices };
	persist();
}

const uid = (p: string) => `${p}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;

export function addCultureVouchers(c: { date: string; montant: number; libelle: string }): void {
	const vouchers = portageState.data.cheques;
	portageState.data = { ...portageState.data, cheques: { ...vouchers, credits: [...vouchers.credits, { id: uid('cc'), ...c }] } };
	persist();
}

export function addVoucherSpend(d: { date: string; montant: number; libelle: string; categoryId: CategoryId; subId?: string }): string {
	const vouchers = portageState.data.cheques;
	const id = uid('cd');
	portageState.data = { ...portageState.data, cheques: { ...vouchers, depenses: [...vouchers.depenses, { id, ...d }] } };
	persist();
	return id;
}

/** Meal paid with the Swile card (quick entry). Returns its id. */
export function addSwileSpend(d: { date: string; montant: number; libelle: string; categoryId: CategoryId; subId?: string }): string {
	const id = uid('sw');
	portageState.data = { ...portageState.data, swile: [...(portageState.data.swile ?? []), { id, ...d }] };
	persist();
	return id;
}

export function removeSwileSpend(id: string): void {
	portageState.data = { ...portageState.data, swile: (portageState.data.swile ?? []).filter((x) => x.id !== id) };
	persist();
}

/** Merges a Swile read (#258) into the portage data; counts of new and replaced entries. */
export function applySwile(wallets: readonly SwileWallet[], operations: readonly SwileOperation[]): { added: number; replaced: number } {
	const r = mergeSwile(portageState.data, wallets, operations, new Date().toISOString());
	portageState.data = r.data;
	persist();
	return { added: r.added, replaced: r.replaced };
}

/** Gift-shop orders read from Swile (#262), merged into the known ones. */
export function applySwileOrders(read: readonly SwileOrder[]): void {
	portageState.data = { ...portageState.data, swileOrders: mergeOrders(portageState.data.swileOrders ?? [], read) };
	persist();
}

/** A Wawashi read (#264): Wawashi holds the whole history, so it replaces the last one. */
export function applyWawashi(claims: readonly WawashiClaim[], withdrawals: readonly WawashiWithdrawal[]): void {
	portageState.data = { ...portageState.data, wawashi: { at: new Date().toISOString(), claims: [...claims], withdrawals: [...withdrawals] } };
	persist();
}

/** A Lucca read (#271): its claims replace the previous ones as provisional expense reports of the months without a PDF. */
export function applyLucca(claims: readonly LuccaClaim[], items: readonly LuccaItem[]): void {
	portageState.data = { ...portageState.data, notes: mergeLuccaReports(portageState.data.notes, claims, items), luccaAt: new Date().toISOString() };
	persist();
}

/** A PDF attached by hand to an order. */
export function attachOrderDocument(orderId: string, name: string): void {
	portageState.data = { ...portageState.data, swileOrders: (portageState.data.swileOrders ?? []).map((o) => (o.id === orderId ? { ...o, documents: [...new Set([...o.documents, name])] } : o)) };
	persist();
}

/** Marks the gift card of a shop order as spent (or not). */
export function setGiftCardUsed(orderId: string, used: boolean): void {
	const now = new Set(portageState.data.cartesUtilisees ?? []);
	if (used) now.add(orderId);
	else now.delete(orderId);
	portageState.data = { ...portageState.data, cartesUtilisees: [...now].sort() };
	persist();
}

/** Notes a payment made on a savings plan. */
export function addPlanPayment(payment: Omit<PlanPayment, 'id'>): void {
	const entry: PlanPayment = { ...payment, id: `ep-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}` };
	portageState.data = { ...portageState.data, epargne: [entry, ...(portageState.data.epargne ?? [])].sort((a, b) => b.date.localeCompare(a.date)) };
	persist();
}

/** Takes a noted payment back. */
export function removePlanPayment(id: string): void {
	portageState.data = { ...portageState.data, epargne: (portageState.data.epargne ?? []).filter((x) => x.id !== id) };
	persist();
}

/** Fund picked on one savings plan (its entry fee is counted); null goes back to the plan's default fund. */
export function setPlanFund(plan: 'pei' | 'pereco', id: string | null): void {
	const funds = { ...portageState.data.epargneFonds };
	if (id && FUNDS.some((f) => f.id === id)) funds[plan] = id;
	else delete funds[plan];
	portageState.data = { ...portageState.data, epargneFonds: funds };
	persist();
}

/** One coordinate of the AXA form 42d; false when the value does not fit the form (kept unchanged). */
export function setAdherentField(key: AdherentText, value: string): boolean {
	const clean = cleanField(key, value);
	if (clean === null) return false;
	const next: Adherent = { ...portageState.data.adherent };
	if (clean) next[key] = clean;
	else delete next[key];
	portageState.data = { ...portageState.data, adherent: next };
	persist();
	return true;
}

export function setAdherentCivility(civilite: 'M' | 'Mme'): void {
	portageState.data = { ...portageState.data, adherent: { ...portageState.data.adherent, civilite } };
	persist();
}

/** Last day the employer confirmed for the payment window under way (AAAA-MM-JJ); null goes back to the usual windows. */
export function setPlanDeadline(date: string | null): void {
	const next = { ...portageState.data };
	if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) next.epargneLimite = date;
	else delete next.epargneLimite;
	portageState.data = next;
	persist();
}

/** Net salary and net taxable salary per € of salary cost, from the newest payslip (see `salaryPerCost`). */
const salaryRatio = $derived(salaryPerCost(portageState.data));
export const getSalaryPerCost = () => salaryRatio;

/** Noted savings plan payments whose payslip is not read yet, per payslip month (see `pendingPays`). */
const pendingPlanPays = $derived(pendingPays(portageState.data.epargne ?? [], new Set(portageState.data.paies.map((p) => p.mois)), salaryRatio));
export const getPendingPlanPays = () => pendingPlanPays;

/** Voluntary PERECO-I payments noted and wired in `year`, deductible from its income. */
export const getPlanDeductible = (year: number): number => deductibleNoted(portageState.data.epargne ?? [], year);

/** Daily Swile cap (€). */
export function swileCap(): number {
	return portageState.data.swilePlafond ?? SWILE_DAILY_CAP;
}

export function setSwileCap(v: number | null): void {
	const next = { ...portageState.data };
	if (v === null || !(v > 0)) delete next.swilePlafond;
	else next.swilePlafond = Math.round(v * 100) / 100;
	portageState.data = next;
	persist();
}

/** Already paid in Swile on a given day (detailed meals). */
export function swileSpentOn(date: string): number {
	return Math.round((portageState.data.swile ?? []).filter((s) => s.date === date).reduce((s, x) => s + x.montant, 0) * 100) / 100;
}

/** Meal vouchers on the payslips (Swile choice offered in the quick entry). */
export function hasSwile(): boolean {
	return portageState.data.paies.some((p) => (p.titresRestaurant?.nombre ?? 0) > 0);
}

export function removeVoucher(id: string): void {
	const c = portageState.data.cheques;
	portageState.data = { ...portageState.data, cheques: { credits: c.credits.filter((x) => x.id !== id), depenses: c.depenses.filter((x) => x.id !== id) } };
	persist();
}

/** Culture voucher balance (credits − spending). */
export function cultureVoucherBalance(): number {
	const c = portageState.data.cheques;
	return Math.round((c.credits.reduce((s, x) => s + x.montant, 0) - c.depenses.reduce((s, x) => s + x.montant, 0)) * 100) / 100;
}
