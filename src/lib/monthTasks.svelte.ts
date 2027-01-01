import { ceilingLeft, eligibleFrom, paymentWindow, PLANS, wireWindow, type PlanId } from './savingsPlan';
import { getIncomeTaxNow } from './incomeTax.svelte';
import { sensitiveEUR } from './format';
import { recordTaxAside, removeTaxAside, taxAsideFor } from './taxAside.svelte';
import { undoable } from './undo.svelte';
import { ameliState, loadAmeli, AMELI_SEND_NOW_URL } from './ameli.svelte';
import { autoBackupState } from './autoBackup.svelte';
import { isLuccaReport } from './lucca';
import { LUCCA_CLAIMS_URL, isLuccaConnected, luccaDraftList } from './lucca.svelte';
import type { LuccaDraftItem } from './lucca';
import { isModuleActive, isRouteEnabled } from './modules.svelte';
import { krakCardState } from './krakCard.svelte';
import { monthTasks, proPurchases, teleworkDeclared, teleworkPreset, type MonthTask } from './monthTasks';
import { getMatches, portageState } from './portage.svelte';
import { portageTodos } from './portageCycle';
import { todayIso } from './rangeCalendar';
import { persistJson } from './storage';
import { getTransactions } from './store.svelte';

/**
 * « À faire ce mois » fed by the live stores (#292): the tasks, the ticks of the month (kept in
 * `budget:month-done`) and the professional purchases set aside (`budget:pro-ignored`, #293).
 */

const DONE_KEY = 'budget:month-done';
const IGNORED_KEY = 'budget:pro-ignored';

const read = <T>(key: string, fallback: T): T => {
	try {
		return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? fallback;
	} catch {
		return fallback;
	}
};

export const monthTasksState = $state({
	done: read<Record<string, string[]>>(DONE_KEY, {}),
	ignored: read<string[]>(IGNORED_KEY, [])
});
undoable(DONE_KEY, () => (monthTasksState.done = read<Record<string, string[]>>(DONE_KEY, {})));
undoable(IGNORED_KEY, () => (monthTasksState.ignored = read<string[]>(IGNORED_KEY, [])));

let ameliAsked = false;
let draftsAsked = false;
const drafts = $state<{ list: LuccaDraftItem[] }>({ list: [] });

/** The Lucca drafts are read once per session (a remote-work draft counts as declared). */
export function ensureLuccaDrafts(): void {
	if (draftsAsked || !isModuleActive('portage') || !isLuccaConnected()) return;
	draftsAsked = true;
	void luccaDraftList()
		.then((l) => (drafts.list = l))
		.catch(() => undefined);
}

/** The Santé data is read once when its module is on (the home page asks). */
export function ensureAmeliLoaded(): void {
	if (isModuleActive('sante') && !ameliState.loaded && !ameliAsked) {
		ameliAsked = true;
		void loadAmeli();
	}
}

const proList = $derived(isModuleActive('portage') ? proPurchases(getTransactions(), getMatches(), new Set(monthTasksState.ignored), todayIso()) : []);

export const getProPurchases = () => proList;

/** The savings plan payment that can start today: window open, user eligible, portage payslips imported; null otherwise. */
function savingsTask(today: string): { windowTo: string; left: { label: string; amount: number }[]; format: (n: number) => string } | null {
	const data = portageState.data;
	const entry = data.compte?.dateEntree;
	const win = paymentWindow(today, data.epargneLimite);
	if (!isModuleActive('portage') || !data.paies.length || !entry || today < eligibleFrom(entry) || !win.open) return null;
	const year = Number(today.slice(0, 4));
	const left = (Object.keys(PLANS) as PlanId[]).map((id) => ({ label: PLANS[id].label, amount: ceilingLeft(id, year, data.epargne ?? []).left }));
	return { windowTo: win.to, left, format: sensitiveEUR };
}

/** Voluntary payments of the noted savings plan payments that are wired this month; null without one. */
function savingsWire(today: string): { amount: number; from: string; to: string; format: (n: number) => string } | null {
	if (!isModuleActive('portage')) return null;
	const due = (portageState.data.epargne ?? []).map((p) => ({ ...wireWindow(p.date), amount: p.voluntary })).filter((w) => w.from.slice(0, 7) === today.slice(0, 7));
	if (!due.length) return null;
	return { amount: Math.round(due.reduce((sum, w) => sum + w.amount, 0) * 100) / 100, from: due[0]!.from, to: due[0]!.to, format: sensitiveEUR };
}

const tasks = $derived.by((): MonthTask[] => {
	const today = todayIso();
	const data = portageState.data;
	const todos = isModuleActive('portage') ? portageTodos(data, getTransactions(), getMatches(), today, 6) : [];
	const telework = teleworkPreset(data.notes);
	const c = autoBackupState.cloud;
	const all = monthTasks({
		today,
		portage: isModuleActive('portage'),
		imports: todos.filter((t) => t.kind === 'import').map((t) => ({ month: t.month, payslip: t.payslip, statement: t.statement })),
		confirm: todos.filter((t) => t.kind === 'confirm' && (t.toConfirm ?? 0) > 0).map((t) => ({ id: t.id, month: t.month, count: t.toConfirm! })),
		luccaCreated: data.notes.filter((n) => isLuccaReport(n) && /cr[ée]{2}e|created/i.test(n.etat ?? '')).map((n) => ({ id: n.numero, month: n.mois })),
		telework: telework && isLuccaConnected() ? { preset: true, declared: teleworkDeclared(data.notes, today.slice(0, 7), drafts.list) } : null,
		pro: proList.length,
		ameli: { active: isModuleActive('sante') && ameliState.loaded, readAt: ameliState.data.readAt },
		cloud: c.loaded && c.target ? { target: c.target, lastAt: c.lastAt, error: c.error, folderAt: autoBackupState.lastAt } : null,
		luccaUrl: LUCCA_CLAIMS_URL,
		ameliUrl: AMELI_SEND_NOW_URL,
		krak: isModuleActive('crypto') ? { months: Object.keys(krakCardState.months) } : null,
		savingsPlan: savingsTask(today),
		savingsWire: savingsWire(today),
		giftVouchers: isModuleActive('portage') && portageState.data.paies.length > 0,
		taxDue: isRouteEnabled('/impot') ? { amount: getIncomeTaxNow().reg.balance, year: getIncomeTaxNow().year, saved: taxAsideFor(getIncomeTaxNow().year), format: sensitiveEUR } : null
	});
	const done = new Set(monthTasksState.done[today.slice(0, 7)] ?? []);
	return all.filter((t) => !done.has(t.id));
});

export const getMonthTasks = () => tasks;

/** Ticks a task for this month (it comes back next month if still due). */
export function tickTask(id: string): void {
	const month = todayIso().slice(0, 7);
	const kept = Object.fromEntries(Object.entries(monthTasksState.done).filter(([m]) => m >= month));
	monthTasksState.done = { ...kept, [month]: [...new Set([...(kept[month] ?? []), id])] };
	persistJson(DONE_KEY, monthTasksState.done);
}

/** Ticks a task and records the money it sets aside for the tax; returns how to take both back. */
export function finishTask(task: MonthTask): (() => void) | null {
	tickTask(task.id);
	if (!task.setAside) return null;
	const date = todayIso();
	const month = date.slice(0, 7);
	recordTaxAside({ month, date, year: task.setAside.year, amount: task.setAside.amount });
	return () => {
		removeTaxAside(month);
		monthTasksState.done = { ...monthTasksState.done, [month]: (monthTasksState.done[month] ?? []).filter((id) => id !== task.id) };
		persistJson(DONE_KEY, monthTasksState.done);
	};
}

/** Sets a purchase aside for good: it is not professional. */
export function ignorePurchase(key: string): void {
	monthTasksState.ignored = [...new Set([...monthTasksState.ignored, key])];
	persistJson(IGNORED_KEY, monthTasksState.ignored);
}
