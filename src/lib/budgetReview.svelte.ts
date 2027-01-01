import { categorize, getCategory } from './categories';
import { budgetState } from './budget.svelte';
import { getMerchantCategoryMap } from './store.svelte';
import { getBudgetTransactions } from './transfers.svelte';
import { monthTotals } from './totals';
import { loanState } from './loans.svelte';
import { getLoanCosts } from './loanCosts.svelte';
import { getAccountsView, getCryptoTotal, getEmployeeSavingsTotal, getNetWorth } from './wealth.svelte';
import { monthsBefore } from './priceItems.svelte';
import { LONG_TERM_INFLATION, livretARate } from './inflation';
import { realReturn } from './realReturn';
import { todayIso } from './rangeCalendar';
import { getAutoRealRate, getBudgetAverages, getLoanPrincipal, PROJECTION_SPREAD } from './projectionBase.svelte';
import { readTarget, referenceSpending } from './emergencyFund';
import { getUsualSpendingMonths } from './usualSpending.svelte';
import { relayConfig } from './quickEntry.svelte';
import { persistJson } from './storage';
import { CRYPTO_ASSUMPTION, EQUITY_ASSUMPTION, SAVINGS_SPREAD, projectSplit, reviewBudget, type ReturnAssumptions, type Review, type ReviewCategory, type ReviewInput, type ReviewPath, type SavingsSplit } from './budgetReview';
import { readReviewAiAnswer, type ReviewAiAnswer, type ReviewAiRequest } from './budgetReviewAi';

/**
 * The « Bilan » of the Analyse IA page, in the browser: gathers what the review reads (averages of
 * the last 12 complete months, pockets, loans, emergency fund target), the ten-year paths, and the
 * AI's reading through the local relay (POST /bilan). The reading is kept with its date so it is
 * still there at the next visit; it is never applied to anything.
 */

const HORIZON_MONTHS = 120;
const TARGET_KEY = 'budget:emergency-target';
const READING_KEY = 'budget:review-reading';
const TIMEOUT_MS = 100_000;
const BUSY_RETRIES = 3;
const BUSY_WAIT_MS = 2500;

const r2 = (n: number) => Math.round(n * 100) / 100;

function stored<T>(key: string): T | null {
	try {
		return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
	} catch {
		return null;
	}
}

const categories = $derived.by((): ReviewCategory[] => {
	const txs = getBudgetTransactions().filter((t) => !(t.account && t.account in loanState.loans));
	const mm = getMerchantCategoryMap();
	const catOf = (tx: Parameters<typeof categorize>[0]) => categorize(tx, budgetState.overrides, undefined, mm);
	const withData = new Set(txs.map((t) => t.booking_date.slice(0, 7)));
	const months = monthsBefore(todayIso().slice(0, 7), 12)
		.filter((m) => withData.has(m))
		.map((m) => monthTotals(txs, m, catOf).byCategory);
	if (!months.length) return [];
	const recent = months.slice(-3);
	const mean = (list: typeof months, id: Parameters<typeof getCategory>[0]) => list.reduce((s, m) => s + (m.get(id) ?? 0), 0) / list.length;
	return [...new Set(months.flatMap((m) => [...m.keys()]))].map((id) => ({ label: getCategory(id).label, monthly: r2(mean(months, id)), recent: r2(mean(recent, id)) }));
});

const input = $derived.by((): ReviewInput => {
	const averages = getBudgetAverages();
	const accounts = getAccountsView();
	const sum = (kind: string) => r2(accounts.filter((a) => a.kind === kind && a.balance > 0).reduce((s, a) => s + a.balance, 0));
	return {
		months: averages.months,
		income: averages.income,
		expenses: averages.expenses,
		categories,
		cash: sum('courant'),
		savings: sum('livret'),
		crypto: r2(getCryptoTotal()),
		locked: r2(getEmployeeSavingsTotal()),
		debts: getLoanCosts().map((c) => ({ label: `Crédit ${c.v.label.replace(/\s+(M|MME|MLLE|MR)\s+.*$/i, '').trim()}`, owed: r2(Math.max(0, -c.v.currentBalance)), rate: c.taux, payment: c.mensualite })),
		usualSpending: referenceSpending(getUsualSpendingMonths()),
		cushion: readTarget(stored(TARGET_KEY)),
		savingsRate: livretARate(todayIso()).taux,
		inflation: LONG_TERM_INFLATION
	};
});

const assumptions = $derived<ReturnAssumptions>({
	livret: { real: Math.round(realReturn(input.savingsRate, input.inflation) * 10) / 10, spread: SAVINGS_SPREAD },
	actions: EQUITY_ASSUMPTION,
	crypto: CRYPTO_ASSUMPTION
});

export function getReviewInput(): ReviewInput {
	return input;
}

export function getReturnAssumptions(): ReturnAssumptions {
	return assumptions;
}

/** The review with amounts written by `money` (the page passes its own formatter, the AI request plain euros). */
export function readReview(money: (n: number) => string): Review {
	return reviewBudget(input, money);
}

/** What goes into the split each month: the usual balance of the budget, nothing when it is negative. */
export function getMonthlySavings(): number {
	return Math.max(0, Math.round(input.income - input.expenses));
}

function withRelief(path: ReviewPath): ReviewPath {
	const principal = getLoanPrincipal();
	const owed = input.debts.reduce((s, d) => s + d.owed, 0);
	const relief = (values: number[]) => values.map((v, m) => Math.round(v + Math.min(owed, principal * m)));
	return { ...path, central: relief(path.central), low: relief(path.low), high: relief(path.high) };
}

/** Net worth over ten years for a split of the monthly savings; loans being repaid lift it until they are cleared. */
export function pathFor(split: SavingsSplit): ReviewPath {
	return withRelief(projectSplit(getNetWorth(), getAutoRealRate(), PROJECTION_SPREAD, getMonthlySavings(), split, assumptions, HORIZON_MONTHS));
}

/** The same path when the monthly savings stay on a current account: they only lose to inflation. */
export function idlePath(): number[] {
	const idle: ReturnAssumptions = { ...assumptions, livret: { real: realReturn(0, input.inflation), spread: 0 } };
	return withRelief(projectSplit(getNetWorth(), getAutoRealRate(), 0, getMonthlySavings(), { livret: 100, actions: 0, crypto: 0 }, idle, HORIZON_MONTHS)).central;
}

// ---------- The AI's reading ----------

interface StoredReading {
	at: string;
	answer: ReviewAiAnswer;
}

const kept = stored<StoredReading>(READING_KEY);

export const reviewAiState = $state({
	asking: false,
	error: '',
	/** Day of the reading shown ('YYYY-MM-DD'). */
	at: kept?.at ?? '',
	answer: (kept?.answer ?? null) as ReviewAiAnswer | null
});

let controller: AbortController | null = null;

export const reviewAiReady = (): boolean => relayConfig() !== null;

export function stopReviewAi(): void {
	controller?.abort();
	controller = null;
	reviewAiState.asking = false;
}

/** Sends the figures the app has computed; the checked reading lands in `reviewAiState`. */
export async function askReviewAi(request: ReviewAiRequest): Promise<void> {
	const r = relayConfig();
	if (!r) {
		reviewAiState.error = 'Relais IA non configuré : branche-le dans l’onglet « Questions ».';
		return;
	}
	controller?.abort();
	const mine = new AbortController();
	controller = mine;
	Object.assign(reviewAiState, { asking: true, error: '' });
	try {
		const signal = AbortSignal.any([mine.signal, AbortSignal.timeout(TIMEOUT_MS)]);
		const post = () => fetch(`${r.url}/bilan`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-ia-token': r.token }, body: JSON.stringify(request), signal });
		let res = await post();
		for (let i = 0; res.status === 409 && i < BUSY_RETRIES && controller === mine; i++) {
			await new Promise((ok) => setTimeout(ok, BUSY_WAIT_MS));
			if (controller !== mine) return;
			res = await post();
		}
		const body = (await res.json().catch(() => ({}))) as { error?: string };
		if (controller !== mine) return;
		if (!res.ok) {
			reviewAiState.error = res.status === 409 ? 'L’IA est occupée par une autre demande : réessaie dans un instant.' : res.status === 401 ? 'Jeton du relais IA refusé : vérifie-le dans l’onglet « Questions ».' : res.status === 404 ? 'Le relais IA ne connaît pas encore le bilan : relance-le (systemctl --user restart budget-ia.service).' : body.error ? `L’IA n’a pas pu répondre : ${body.error}` : 'L’IA n’a pas pu répondre.';
			return;
		}
		const answer = readReviewAiAnswer(JSON.stringify(body), request);
		if (!answer) {
			reviewAiState.error = 'Réponse de l’IA illisible.';
			return;
		}
		Object.assign(reviewAiState, { answer, at: request.aujourdhui });
		persistJson(READING_KEY, { at: request.aujourdhui, answer } satisfies StoredReading);
	} catch {
		if (controller === mine && !mine.signal.aborted) reviewAiState.error = 'Relais IA injoignable ou trop lent.';
	} finally {
		if (controller === mine) {
			reviewAiState.asking = false;
			controller = null;
		}
	}
}
