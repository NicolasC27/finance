import { balanceForecast, type BalanceForecast } from './balanceForecast';
import { categorize } from './categories';
import { isBankTx, isPending, signedAmount, spendAmount } from './data';
import { PACE_ENVELOPES } from './envelopePace';
import { dataFreshness } from './freshness';
import { todayIso } from './rangeCalendar';
import { budgetState } from './budget.svelte';
import { addDays } from './schedule';
import { getExpectedPay, getExpectedPays, getOverdue, getSchedule, getDataEnd } from './schedule.svelte';
import { accountOf } from './scope';
import { persistRaw } from './storage';
import { getMerchantCategoryMap, getTransactions } from './store.svelte';
import { isBudgetFlow, lastFlowDate } from './totals';
import { getBudgetTransactions } from './transfers.svelte';
import { getAccountsView } from './wealth.svelte';

/**
 * Projected balance, app side (balanceForecast.ts): the balance of the current accounts as the
 * home page shows it (declared by the statements), the reliable deadlines that leave the account
 * (direct debits, loans, taxes, the car), the expected pay and the other money expected (a refunded settlement), and the average daily spending of the
 * variable envelopes when the user asks for it (a preference of this browser). Nothing without a
 * declared balance on recent data: old statements leave the debits since then unknown.
 */

const SPEND_KEY = 'budget:forecast-spend';
/** Deadlines that leave the current account (same kinds as the home ribbon). */
const ACCOUNT_KINDS: ReadonlySet<string> = new Set(['debit', 'loan', 'tax', 'car']);
/** Days of statements behind the daily spending average. */
const SPEND_WINDOW_DAYS = 30;

function loadSpendFlag(): boolean {
	if (typeof localStorage === 'undefined') return false;
	try {
		return localStorage.getItem(SPEND_KEY) === 'on';
	} catch {
		return false;
	}
}

export const forecastPrefs = $state({ spend: loadSpendFlag() });

/** Counts (or not) the daily spending of the variable envelopes in the projection; persisted. */
export function setForecastSpend(on: boolean): void {
	forecastPrefs.spend = on;
	persistRaw(SPEND_KEY, on ? 'on' : 'off');
}

const confirmedBudget = $derived(getBudgetTransactions().filter((tx) => !isPending(tx)));

/** Current accounts, as the home « Solde actuel »: null without a register (demo flows). */
const liquidIds = $derived.by((): Set<string> | null => {
	const accounts = getAccountsView();
	if (accounts.length === 0) return null;
	const current = accounts.filter((a) => a.kind === 'courant');
	const pick = current.length > 0 ? current : accounts.filter((a) => a.kind !== 'pret' && a.kind !== 'livret');
	return new Set((pick.length > 0 ? pick : accounts).map((a) => a.id));
});

const liquidBalance = $derived.by((): number => {
	const ids = liquidIds;
	if (!ids) return Math.round(getTransactions().filter((tx) => !isPending(tx) && isBankTx(tx)).reduce((s, tx) => s + signedAmount(tx), 0) * 100) / 100;
	return Math.round(getAccountsView().filter((a) => ids.has(a.id)).reduce((s, a) => s + a.balance, 0) * 100) / 100;
});

const fresh = $derived(!dataFreshness(lastFlowDate(confirmedBudget), todayIso())?.stale);

/** Average daily spending of the variable envelopes over the last 30 days of statements (0 without data). */
const dailySpend = $derived.by((): number => {
	const end = getDataEnd();
	if (!end) return 0;
	const start = addDays(end, -SPEND_WINDOW_DAYS);
	const mm = getMerchantCategoryMap();
	let total = 0;
	for (const tx of confirmedBudget) {
		if (!isBudgetFlow(tx) || tx.booking_date <= start || tx.booking_date > end) continue;
		const id = categorize(tx, budgetState.overrides, undefined, mm);
		if (!PACE_ENVELOPES.has(id)) continue;
		total += spendAmount(tx, id) ?? 0;
	}
	return Math.round((total / SPEND_WINDOW_DAYS) * 100) / 100;
});

const forecast = $derived.by((): BalanceForecast | null => {
	const today = todayIso();
	if (liquidIds === null || !fresh || !getDataEnd()) return null;
	const schedule = [...getOverdue(), ...getSchedule(100)].filter((i) => ACCOUNT_KINDS.has(i.kind) || (i.kind === 'income' && i.series !== 'pay'));
	return balanceForecast({ balance: liquidBalance, today, schedule, pay: getExpectedPay(), pays: getExpectedPays(), dailySpend: forecastPrefs.spend ? dailySpend : 0 });
});

/** The projection from today, null when the balance is not a declared and recent one. */
export function getBalanceForecast(): BalanceForecast | null {
	return forecast;
}

/** What the variable envelopes cost per day lately (the toggle's figure). */
export function getDailySpendEstimate(): number {
	return dailySpend;
}

/** Day the projected balance first goes below zero, null when it never does. */
export function getOverdraftDate(): string | null {
	const f = forecast;
	return f && f.low.balance < 0 ? (f.days.find((d) => d.balance < 0)?.date ?? f.low.date) : null;
}
