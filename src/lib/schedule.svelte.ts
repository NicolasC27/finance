import { taxAsideState } from './taxAside.svelte';
import { budgetState } from './budget.svelte';
import { getBudgetTransactions } from './transfers.svelte';
import { isComputedEntry, isPending, isPlannedInstalment, signedAmount, sortByDate } from './data';
import { detectRecurring, forecastRefIso, type RecurringItem } from './forecast';
import { getMerchantCategoryMap, getTransactions } from './store.svelte';
import { categorize, txKey } from './categories';
import { flowKind } from './flow';
import { amortizedEndMonth, getLoanCosts } from './loanCosts.svelte';
import { getTaxNotices } from './taxes.svelte';
import { assetsState } from './assets.svelte';
import { vehicleSheet } from './car.svelte';
import { natixisState } from './natixisHoldings.svelte';
import { goalsState } from './goals.svelte';
import { isModuleActive, isRouteEnabled } from './modules.svelte';
import { getSettlementEstimates } from './incomeTax.svelte';
import { addDays, addMonths, daysBetween, isLoanLabel, buildSchedule, carItems, goalItems, instalmentItems, loanItems, recurringItems, rentItems, rentSource, savingsItems, taxEstimateItems, taxItems, taxAsideItems, usualDayOfMonth, VARIABLE_SUBS, type ScheduleItem, type SeriesFact } from './schedule';
import { subcategorize } from './subcategories';
import { billingMode, energyOneOffs, readGasSettlement } from './linky';
import { gasInvoices, gasTariff, getElectricityDebits, getGasDebits, lastInvoice, linkyState } from './linky.svelte';
import { meteredBill, usualDebitDay } from './nextDebits';
import { regulDueInMonth } from './energyGlance';
import { getPendingPlanPays, portageState } from './portage.svelte';
import { shiftPortageMonth } from './portage';
import { expectedPayDate, nextTransfer } from './portageCycle';
import { mainIncome, type NextPay } from './payday';
import { payItems, settlementItem, SETTLED_WINDOW, type PaySource } from './scheduleIncome';
import { todayIso } from './rangeCalendar';
import { formatDateShort } from './format';
import { detectNewSubscriptions, newSubscriptionItems } from './newSubscriptions';
import { getWawashiCredits, getWawashiView } from './wawashi.svelte';
import { wawashiScheduleItems } from './wawashi';

/**
 * Schedule, app side: reads every source (detected direct debits, payments in several times,
 * loans, tax notices and the settlement estimated before them, vehicles, employee savings, goals) and builds the merged list once, from the
 * first day of the current month (its part gone by draws the « Mois type ») over the longest
 * horizon; pages cut it. The computed entries (portage documents, cash wallet) never feed it: a
 * weekly market paid in cash is no direct debit to come.
 */

export const MAX_HORIZON = 365;

const confirmed = $derived(getBudgetTransactions().filter((tx) => !isPending(tx) && !isComputedEntry(tx)));
const dataEnd = $derived(sortByDate(confirmed)[confirmed.length - 1]?.booking_date ?? '');
const fromIso = $derived(forecastRefIso(dataEnd));
const recurring = $derived(fromIso ? detectRecurring(confirmed, budgetState.overrides, fromIso, getMerchantCategoryMap()) : []);
const fixedDebits = $derived(recurring.filter((r) => r.kind === 'debit' && r.fixed && flowKind(r.categoryId) === 'expense' && !VARIABLE_SUBS.has(r.subId ?? '')));
/**
 * Direct-debit series of the electricity billed on actual use (Énergie module on, an electricity invoice
 * imported): the fixed debit whose last occurrence is the last electricity debit.
 */
const meteredSeries = $derived.by((): string | null => {
	if (!isModuleActive('energie') || !lastInvoice()) return null;
	const debits = getElectricityDebits();
	if (billingMode(linkyState.data, debits, fromIso) !== 'monthly') return null;
	const last = debits.filter((d) => d.amount > 0).sort((a, b) => a.date.localeCompare(b.date)).at(-1);
	const r = last && fixedDebits.find((f) => f.lastDate === last.date && Math.abs(Math.abs(f.lastAmount) - last.amount) < 0.01);
	return r ? `debit:${r.key}` : null;
});

/** Months of pay listed ahead (the schedule's year). */
const PAY_MONTHS = 12;

/**
 * Pay to come: the portage salary when the module runs on imported payslips (each month's date from
 * its payslip or the usual payment day, the amount of the payslip waiting to be paid, else the latest
 * net paid without its expense refund), else the main monthly income detected on the statements.
 */
const paySource = $derived.by((): PaySource | null => {
	const today = todayIso();
	const data = portageState.data;
	if (isModuleActive('portage') && data.paies.length) {
		const txs = getTransactions();
		const next = nextTransfer(data, txs, today);
		const last = [...data.paies].sort((a, b) => a.mois.localeCompare(b.mois)).at(-1)!;
		if (next) {
			const pending = new Map(getPendingPlanPays().map((p) => [p.month, p.payLess]));
			const dates = Array.from({ length: PAY_MONTHS }, (_, k) => {
				const month = shiftPortageMonth(next.month, k);
				const date = k === 0 ? next.date : expectedPayDate(data, month, txs);
				const less = pending.get(month);
				return { date: date < today ? today : date, exact: k === 0 && !next.estimated, ...(k === 0 && next.amount !== undefined ? { amount: next.amount } : {}), ...(less ? { less: { amount: less, why: 'abondement du plan d’épargne noté' } } : {}) };
			});
			return { label: 'Salaire portage', href: '/portage', dates, usual: Math.round((last.netPaye - Math.abs(last.rembFrais)) * 100) / 100, usualNote: 'net du dernier bulletin, hors frais remboursés' };
		}
	}
	const main = mainIncome(recurring);
	if (!main) return null;
	let first = main.nextDate;
	for (let k = 1; first < today && k <= 24; k++) first = addMonths(main.nextDate, k);
	if (first < today) return null;
	const exact = main.confidence === 'haute';
	return { label: main.label, href: '/budget', dates: Array.from({ length: PAY_MONTHS }, (_, k) => ({ date: addMonths(first, k), exact, amount: main.amount })), usual: main.amount, usualNote: 'montant habituel' };
});

/**
 * Next yearly gas settlement the Énergie page shows (two thirds of its year read): on the month set
 * there, else on the next invoice's date plus the days the last settlement took from its invoice to
 * the bank.
 */
const gasSettlementItem = $derived.by((): ScheduleItem | null => {
	if (!isModuleActive('energie') || !fromIso) return null;
	const inv = gasInvoices().at(-1);
	const s = readGasSettlement(inv, linkyState.data.gas?.readings ?? [], gasTariff());
	if (!inv || !s || s.cost <= 0) return null;
	const debits = getGasDebits();
	const oneOffs = [...new Set([...energyOneOffs(debits), ...[...debits, ...getElectricityDebits()].filter((d) => d.amount < 0)].map((d) => d.date))].sort();
	const paidOn = oneOffs.find((d) => d >= inv.date && daysBetween(inv.date, d) <= SETTLED_WINDOW);
	const month = linkyState.data.regulMonths?.gas;
	const due = month ? regulDueInMonth(month, todayIso(), s.due, usualDebitDay(debits)) : addDays(s.due, paidOn ? daysBetween(inv.date, paidOn) : 0);
	return settlementItem({ energy: 'gas', balance: s.balance, due, from: s.from, to: s.to, cost: s.cost, planned: s.planned }, oneOffs, fromIso);
});

const kwhText = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} kWh`;

/** The electricity debits still to come at their Linky estimate (nextDebits.meteredBill), the others as detected. */
function withMeteredBills(items: ScheduleItem[], from: string): ScheduleItem[] {
	const series = meteredSeries;
	const invoice = lastInvoice();
	if (!series || !invoice) return items;
	const readings = linkyState.data.readings;
	return items.map((i) => {
		if (i.series !== series || i.done || i.overdue || i.date < from) return i;
		const bill = meteredBill(readings, invoice, i.date);
		if (!bill) return i;
		const pace = bill.readDays < bill.days ? ` lus en ${bill.readDays} j sur ${bill.days}, au même rythme jusqu’au ${formatDateShort(bill.to)}` : ` du ${formatDateShort(bill.from)} au ${formatDateShort(bill.to)}`;
		return { ...i, amount: bill.amount, estimate: `≈ d’après Linky : ${kwhText(bill.kwh)}${pace} × ${bill.kwhPrice.toLocaleString('fr-FR', { maximumFractionDigits: 4 })} €/kWh + abonnement` };
	});
}

const debitKind = (r: RecurringItem) => (r.categoryId === 'impots' ? ('tax' as const) : isLoanLabel(r.label) ? ('loan' as const) : ('debit' as const));

const schedule = $derived.by((): ScheduleItem[] => {
	const from = fromIso;
	if (!from) return [];
	const start = `${from.slice(0, 7)}-01`;
	const to = addDays(from, MAX_HORIZON);
	const debits = fixedDebits
		.filter((r) => r.active)
		.map((r) => ({ key: r.key, label: r.label, amount: r.currentAmount, lastAmount: r.lastAmount, cadence: r.cadence, nextDate: r.nextDate, confidence: r.confidence, sigma: r.sigma, tax: debitKind(r) === 'tax', loan: debitKind(r) === 'loan', categoryId: r.categoryId, lastDate: r.lastDate, occurrences: r.occurrences, ...(r.usualDay !== null ? { usualDay: r.usualDay } : {}) }));
	const loans = getLoanCosts().map((c) => {
		const dates = c.echeances.map((e) => e.date).sort();
		return {
			accountId: c.v.accountId,
			label: c.v.label,
			payment: c.mensualite,
			lastPaymentDate: dates.at(-1) ?? null,
			...(dates.length ? { day: usualDayOfMonth(dates.slice(-12)) } : {}),
			endMonth: amortizedEndMonth(c.v.accountId) ?? (c.v.monthsRemaining > 0 ? c.v.endMonth : null)
		};
	});
	const vehicles = isModuleActive('voiture') ? assetsState.biens.filter((b) => b.type === 'vehicule').sort((a, b) => b.purchaseDate.localeCompare(a.purchaseDate)) : [];
	const cars = vehicles.map((b) => ({ id: b.id, name: b.name, milestones: vehicleSheet(b, from).etapes.filter((m) => m.id !== 'releve') }));
	const mm = getMerchantCategoryMap();
	const rentPayments = confirmed
		.filter((t) => signedAmount(t) < 0 && subcategorize(t, budgetState.overrides, undefined, mm) === 'loyer-charges')
		.map((t) => ({ date: t.booking_date, amount: -signedAmount(t) }));
	const instalments = getBudgetTransactions()
		.filter(isPlannedInstalment)
		.map((t) => ({ key: txKey(t), date: t.booking_date, label: t.remittance_information.join(' '), amount: Math.abs(signedAmount(t)), n: t.instalment!.n, of: t.instalment!.of, categoryId: categorize(t, budgetState.overrides, undefined, mm) }));
	return withMeteredBills(buildSchedule(
		[
			rentItems(rentSource(rentPayments, from), start, to),
			recurringItems(debits, start, to, dataEnd),
			instalmentItems(instalments, start, to),
			loanItems(loans, addDays(start, -5), to),
			taxItems(getTaxNotices(), start, to),
			isRouteEnabled('/impot') ? taxEstimateItems(getSettlementEstimates(), todayIso(), start, to) : [],
			taxAsideItems(taxAsideState.list, start, to),
			carItems(cars, start, to),
			savingsItems(natixisState.holdings?.holdings ?? [], start, to),
			goalItems(goalsState.goals, start, to),
			payItems(paySource, from, to),
			gasSettlementItem ? [gasSettlementItem] : [],
			isModuleActive('portage') ? wawashiScheduleItems(getWawashiView(), getWawashiCredits(), from, to) : []
		],
		start,
		to,
		from
	), from);
});
const upcoming = $derived(schedule.filter((i) => i.date >= fromIso && !i.done && !i.overdue));

/** New subscriptions seen twice only: their next debit, tentative, kept apart from the schedule (newSubscriptions.ts). */
const tentative = $derived.by((): ScheduleItem[] => {
	if (!fromIso) return [];
	const known = new Set(recurring.map((r) => r.key));
	const subs = detectNewSubscriptions(confirmed, known, fromIso, budgetState.overrides, getMerchantCategoryMap());
	return subs.length ? newSubscriptionItems(subs, fromIso, addDays(fromIso, MAX_HORIZON), schedule) : [];
});

/** Recent life of the fixed direct debits (still expected or stopped): new ones, price steps, ended ones. */
const facts = $derived(
	fixedDebits.map(
		(r): SeriesFact => ({ series: `debit:${r.key}`, label: r.label, kind: debitKind(r), categoryId: r.categoryId, cadence: r.cadence, amount: r.lastAmount, firstDate: r.firstDate, lastDate: r.lastDate, occurrences: r.occurrences, active: r.active, priceStep: r.priceStep })
	)
);

/**
 * Usual monthly net pay: the monthly income credits regular in date and amount (at least three,
 * spread of the amounts within 20 % of their median), summed. Null when none is that reliable.
 */
const netPay = $derived.by((): number | null => {
	const pay = recurring.filter((r) => r.kind === 'credit' && r.categoryId === 'revenus' && r.cadence === 'mensuelle' && r.active && r.confidence !== 'faible' && r.occurrences >= 3 && r.medianAmount > 0 && r.amountSigma <= r.medianAmount * 0.2);
	return pay.length ? Math.round(pay.reduce((s, r) => s + r.medianAmount, 0) * 100) / 100 : null;
});

/** Recurring operations detected from the reference day (credits included: the home ribbon reads the expected income). */
export function getRecurring(): RecurringItem[] {
	return recurring;
}

/** Fixed charges detected on the statements (direct debits, rent, loans): the series behind the schedule. */
export function getFixedDebits(): RecurringItem[] {
	return fixedDebits;
}

/** Reference day of the schedule (today, or the last operation when it is later). */
export function getScheduleFrom(): string {
	return fromIso;
}

/** Merged deadlines still to come from the reference day over `days` days. */
export function getSchedule(days: number = MAX_HORIZON): ScheduleItem[] {
	if (!fromIso) return [];
	const to = addDays(fromIso, days);
	return days >= MAX_HORIZON ? upcoming : upcoming.filter((i) => i.date <= to);
}

/**
 * Next debit of each new subscription seen twice only: muted, never counted. Only the Échéancier
 * lists them; totals, charges, the balance forecast and the pay bar read `getSchedule`.
 */
export function getTentativeDeadlines(): ScheduleItem[] {
	return tentative;
}

/** Every deadline of the current month, its part gone by included (done, passed or late). */
export function getMonthSchedule(): ScheduleItem[] {
	if (!fromIso) return [];
	const next = addMonths(`${fromIso.slice(0, 7)}-01`, 1);
	return schedule.filter((i) => i.date < next && !(i.overdue && i.date < `${fromIso.slice(0, 7)}-01`));
}

/** Direct debits expected on a day the statements already cover and not seen yet. */
export function getOverdue(): ScheduleItem[] {
	return schedule.filter((i) => i.overdue);
}

/** Recent life of the fixed direct debits (« Ce qui change »). */
export function getSeriesFacts(): SeriesFact[] {
	return facts;
}

/** Next expected pay (portage salary, else the main monthly income), as the pay bar and the projection read it. */
export function getExpectedPay(): NextPay | null {
	const today = todayIso();
	const first = upcoming.find((i) => i.kind === 'income' && i.series === 'pay' && i.date >= today && i.amount !== undefined);
	return first ? { date: first.date, label: first.label, amount: first.amount! } : null;
}

/** Every pay to come, each on its own date and amount (the projection's pay days). */
export function getExpectedPays(): NextPay[] {
	const today = todayIso();
	return upcoming.filter((i) => i.kind === 'income' && i.series === 'pay' && i.date >= today && i.amount !== undefined).map((i) => ({ date: i.date, label: i.label, amount: i.amount! }));
}

/** Usual monthly net pay from the regular income credits, null when not reliable. */
export function getNetPay(): number | null {
	return netPay;
}

/** Last day the bank statements cover ('' without data). */
export function getDataEnd(): string {
	return dataEnd;
}
