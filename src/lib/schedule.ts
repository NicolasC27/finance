/**
 * Single schedule (pure, testable): every dated deadline the app knows — recurring direct debits,
 * payments in several times, loan instalments and end dates, tax balances, car milestones, employee
 * savings releases, savings goals — merged into one chronological list without duplicates. Bank
 * movements (direct debits, rent, loan instalments) fall on their usual day of the month moved to
 * the next business day, as the bank books them.
 */

import { CATEGORIES, getCategory } from './categories';
import type { CategoryId } from './types';

export type ScheduleKind = 'debit' | 'loan' | 'tax' | 'car' | 'savings' | 'goal' | 'income';

export type Cadence = 'hebdomadaire' | 'mensuelle' | 'trimestrielle' | 'annuelle';

export interface ScheduleItem {
	/** Stable id (source + date): duplicates of one source collapse on it. */
	id: string;
	/** ISO date (AAAA-MM-JJ). */
	date: string;
	kind: ScheduleKind;
	/** Budget category of a direct debit or of the rent: its group on the page. */
	categoryId?: CategoryId;
	label: string;
	detail?: string;
	/** Expected amount (€, positive) when known. */
	amount?: number;
	/** Page that shows the source. */
	href: string;
	/** Amount masked in privacy mode (wealth, loans). */
	sensitive?: boolean;
	/** Reliability of a detected recurrence. */
	confidence?: 'haute' | 'moyenne' | 'faible';
	/** Why the date or the amount may be wrong (tooltip of a low-confidence deadline). */
	doubt?: string;
	/** Commitment the deadline belongs to (one direct debit, the rent, one loan): its occurrences share it. */
	series?: string;
	/** Rhythm of a commitment that repeats (direct debits, rent, loan instalments). */
	cadence?: Cadence;
	/** Facts behind a detected direct debit: last amount and date on the statements, number of occurrences. */
	seen?: { amount: number; date: string; count: number };
	/** Occurrence already on the statements (this month's part already gone by). */
	done?: boolean;
	/** Expected, its date gone by on statements that cover it, and not seen: shown late, never pushed one cycle. */
	overdue?: boolean;
	/** Last instalment of a loan or of a payment in several times. */
	final?: boolean;
	/** Amount reckoned rather than repeated (shown « ≈ »): how, for the tooltip. */
	estimate?: string;
	/** Hint of a new subscription seen twice only (newSubscriptions.ts): listed muted, never counted in a total. */
	tentative?: boolean;
}

/** Source of a deadline, in the plural: what the total of a list covers. */
export const KIND_LABELS: Readonly<Record<ScheduleKind, string>> = {
	debit: 'Prélèvements',
	loan: 'Crédits',
	tax: 'Impôts',
	car: 'Voiture',
	savings: 'Épargne salariale',
	goal: 'Objectifs',
	income: 'Rentrées'
};

/**
 * Group of a deadline, one icon and one colour wherever it is shown: the budget category for direct
 * debits and rent, taxes and the car under their own category, and three groups outside the budget.
 */
export type ScheduleGroup = CategoryId | 'loan' | 'savings' | 'goal';

/**
 * Groups outside the budget categories. Crédits takes the free hue farthest from the 13 category
 * colours (OKLab ΔE ≥ 12.8, ≥ 8.2 with colour blindness, ≥ 3.7:1 on the five theme surfaces;
 * checked on 2026-10-06), Épargne salariale the colour of the savings category (never a deadline
 * itself), Objectifs the champagne of the goal rings.
 */
const OWN_GROUPS: Readonly<Record<'loan' | 'savings' | 'goal', { label: string; color: string }>> = {
	loan: { label: KIND_LABELS.loan, color: '#8966e9' },
	savings: { label: KIND_LABELS.savings, color: getCategory('epargne').color },
	goal: { label: KIND_LABELS.goal, color: '#c9a86c' }
};

/** Order of the groups in filters and legends: budget categories first, « Autre » last. */
export const GROUP_ORDER: readonly ScheduleGroup[] = [...CATEGORIES.map((c) => c.id).filter((id) => id !== 'autre'), 'loan', 'savings', 'goal', 'autre'];

export function scheduleGroup(item: ScheduleItem): ScheduleGroup {
	if (item.kind === 'loan' || item.kind === 'savings' || item.kind === 'goal') return item.kind;
	if (item.kind === 'tax') return 'impots';
	if (item.kind === 'car') return 'voiture';
	return item.categoryId ?? 'autre';
}

function isOwnGroup(group: ScheduleGroup): group is keyof typeof OWN_GROUPS {
	return Object.hasOwn(OWN_GROUPS, group);
}

export function groupLabel(group: ScheduleGroup): string {
	return isOwnGroup(group) ? OWN_GROUPS[group].label : getCategory(group).label;
}

/** Mark colour of a group (always shown next to its label or its icon). */
export function groupColor(group: ScheduleGroup): string {
	return isOwnGroup(group) ? OWN_GROUPS[group].color : getCategory(group).color;
}

const KIND_ORDER: readonly ScheduleKind[] = ['income', 'tax', 'loan', 'debit', 'car', 'savings', 'goal'];

const DAY = 86_400_000;
const utc = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

export function addDays(date: string, n: number): string {
	return iso(utc(date) + n * DAY);
}

/** Same day `n` months later, clamped to the month's last day (31 jan + 1 → 28/29 feb). */
export function addMonths(date: string, n: number): string {
	const [y, m, d] = date.split('-').map(Number) as [number, number, number];
	const total = y * 12 + (m - 1) + n;
	const year = Math.floor(total / 12);
	const month = total % 12;
	const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
	return `${year}-${String(month + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** Day `day` of a month (AAAA-MM), clamped to its last day. */
export function dayOfMonth(month: string, day: number): string {
	const [y, m] = month.split('-').map(Number) as [number, number];
	const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
	return `${month}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

export function daysBetween(from: string, to: string): number {
	return Math.round((utc(to) - utc(from)) / DAY);
}

/** Easter Sunday of a year (anonymous Gregorian algorithm). */
function easter(year: number): string {
	const a = year % 19;
	const b = Math.floor(year / 100);
	const c = year % 100;
	const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((8 * b + 13) / 25)) / 3) + 15) % 30;
	const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
	const m = Math.floor((a + 11 * h + 22 * l) / 451);
	const month = Math.floor((h + l - 7 * m + 114) / 31);
	const day = ((h + l - 7 * m + 114) % 31) + 1;
	return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const holidayCache = new Map<number, ReadonlySet<string>>();

/** The eleven public holidays of metropolitan France in a year: banks book nothing on them. */
export function frenchHolidays(year: number): ReadonlySet<string> {
	const cached = holidayCache.get(year);
	if (cached) return cached;
	const e = easter(year);
	const fixed = ['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25'].map((d) => `${year}-${d}`);
	const set = new Set([...fixed, addDays(e, 1), addDays(e, 39), addDays(e, 50)]);
	holidayCache.set(year, set);
	return set;
}

/** A day the bank books operations: neither a weekend nor a public holiday. */
export function isBusinessDay(date: string): boolean {
	const weekday = new Date(utc(date)).getUTCDay();
	return weekday !== 0 && weekday !== 6 && !frenchHolidays(Number(date.slice(0, 4))).has(date);
}

/** The day itself when the bank books on it, else the next business day (a debit due on Saturday posts on Monday). */
export function nextBusinessDay(date: string): string {
	let d = date;
	while (!isBusinessDay(d)) d = addDays(d, 1);
	return d;
}

/**
 * Usual day of the month of a series of dates: the median of their days, read across a month end
 * (a debit of the 30th moved to the 2nd counts as the 32nd, so it does not drag the median).
 */
export function usualDayOfMonth(dates: readonly string[]): number {
	const days = dates.map((d) => Number(d.slice(8, 10)));
	if (!days.length) return 1;
	const wraps = Math.max(...days) - Math.min(...days) > 15;
	const read = days.map((d) => (wraps && d < 15 ? d + 31 : d)).sort((a, b) => a - b);
	const mid = read.length % 2 ? read[(read.length - 1) / 2]! : Math.round((read[read.length / 2 - 1]! + read[read.length / 2]!) / 2);
	return mid > 31 ? mid - 31 : mid;
}

/** The date on the usual day nearest to `date` (its month, the one before or after): the date an occurrence was due. */
export function nominalDate(date: string, day: number): string {
	const month = date.slice(0, 7);
	const candidates = [-1, 0, 1].map((k) => dayOfMonth(addMonths(`${month}-01`, k).slice(0, 7), day));
	return candidates.reduce((best, c) => (Math.abs(daysBetween(date, c)) < Math.abs(daysBetween(date, best)) ? c : best));
}

const MONTHS_PER_STEP: Readonly<Record<Exclude<Cadence, 'hebdomadaire'>, number>> = { mensuelle: 1, trimestrielle: 3, annuelle: 12 };

/** Days between two occurrences of a cadence. */
export function cadenceDays(cadence: Cadence): number {
	return cadence === 'hebdomadaire' ? 7 : cadence === 'mensuelle' ? 30.4 : cadence === 'trimestrielle' ? 91.3 : 365.25;
}

/** Monthly equivalent of an amount paid at a cadence. */
export function monthlyEquivalent(amount: number, cadence: Cadence): number {
	return cadence === 'hebdomadaire' ? (amount * 52) / 12 : cadence === 'mensuelle' ? amount : amount / MONTHS_PER_STEP[cadence];
}

/**
 * Booking dates of a series after its last occurrence: the `k`-th one (k ≥ 1) is the usual day of
 * the month `k` steps after the month the last one was due, on the next business day. A weekend
 * shift of the last occurrence never moves the whole series; a weekly series counts in weeks.
 */
export function seriesDate(lastDate: string, usualDay: number | undefined, cadence: Cadence, k: number): string {
	if (cadence === 'hebdomadaire' || usualDay === undefined) return nextBusinessDay(cadence === 'hebdomadaire' ? addDays(lastDate, 7 * k) : addMonths(lastDate, MONTHS_PER_STEP[cadence] * k));
	const due = nominalDate(lastDate, usualDay);
	return nextBusinessDay(dayOfMonth(addMonths(`${due.slice(0, 7)}-01`, MONTHS_PER_STEP[cadence] * k).slice(0, 7), usualDay));
}

/** Days after its booking date an unseen debit is called late: the bank may post it a day or two later. */
export const OVERDUE_GRACE = 3;

/**
 * A detected direct debit whose date has just gone by (within the grace days) and that the
 * statements do not show yet (#300): still to come out of the account, so the forecasts count it today.
 */
export const isAwaited = (item: { id: string; date: string; done?: boolean; overdue?: boolean }, today: string): boolean =>
	!item.overdue && !item.done && item.id.startsWith('debit:') && item.date < today && item.date >= addDays(today, -OVERDUE_GRACE);

/** Two amounts of one fixed charge at the same price (within 1 %). */
export function samePrice(x: number, y: number): boolean {
	return Math.abs(x - y) <= Math.max(0.01, y * 0.01);
}

/**
 * What a fixed charge costs now, from its amounts in date order: the last one once the one before
 * confirms it (the same price twice in a row), else the median (a single different amount, a
 * pro-rata or a one-off, is no new price, as in `priceStep`).
 */
export function confirmedAmount(amounts: readonly number[]): number {
	const last = amounts.at(-1);
	if (last === undefined) return 0;
	const before = amounts.at(-2);
	if (before !== undefined && samePrice(before, last)) return last;
	const s = [...amounts].sort((a, b) => a - b);
	const mid = s.length >> 1;
	return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/**
 * Price step of a fixed charge: the old price seen twice in a row, then the new price seen twice
 * (a single different amount, a pro-rata or a one-off, is no new price). Null otherwise.
 */
export function priceStep(occurrences: readonly { date: string; amount: number }[]): { from: number; to: number; since: string } | null {
	const n = occurrences.length;
	if (n < 4) return null;
	const [a, b, c, d] = occurrences.slice(-4) as [(typeof occurrences)[number], (typeof occurrences)[number], (typeof occurrences)[number], (typeof occurrences)[number]];
	if (!samePrice(a.amount, b.amount) || !samePrice(c.amount, d.amount)) return null;
	if (Math.abs(c.amount - b.amount) < Math.max(0.5, b.amount * 0.01)) return null;
	return { from: b.amount, to: d.amount, since: c.date };
}

export interface RecurringSource {
	key: string;
	label: string;
	/** Expected amount (€): for a fixed charge, its confirmed price (`confirmedAmount`). */
	amount: number;
	/** Amount of the last occurrence seen, when it may differ from the expected one. */
	lastAmount?: number;
	cadence: Cadence;
	/** Next expected date (used when the last occurrence is not given). */
	nextDate: string;
	confidence: 'haute' | 'moyenne' | 'faible';
	/** Spread of the days between two occurrences (σ, days). */
	sigma?: number;
	/** Tax direct debit (withholding tax, instalments) rather than a plain one. */
	tax?: boolean;
	/** Loan instalment debited from the current account (no loan account in the app). */
	loan?: boolean;
	/** Budget category of the debit. */
	categoryId?: CategoryId;
	/** Last occurrence on the statements: the series is projected from the month it was due. */
	lastDate?: string;
	/** Usual day of the month of the occurrences (monthly and longer cadences). */
	usualDay?: number;
	/** Number of occurrences seen. */
	occurrences?: number;
}

const LOAN_LABEL = /\b(PRET|ECH(EANCE)?S?( DE)? (PRET|CREDIT)|CREDIT (AUTO|CONSO|IMMO)|PASSEPORT CREDIT|COFIDIS|CETELEM|SOFINCO|FRANFINANCE|ONEY|YOUNITED|FLOA|CREDIPAR|DIAC|MENSUALITE)\b/;

/** Does a debit label look like a loan instalment (« Ech prêt auto », « Cetelem »)? */
export function isLoanLabel(label: string): boolean {
	return LOAN_LABEL.test(label.toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, ''));
}

/** Reason a detected recurrence may miss its date, for the uncertain and probable ones. */
function recurringDoubt(r: RecurringSource): string | null {
	if (r.confidence === 'haute') return null;
	const spread = r.sigma !== undefined && r.sigma > 0 ? ` (±${Math.round(r.sigma)} j)` : '';
	return r.confidence === 'faible' ? `Dates irrégulières entre deux prélèvements${spread} : la date peut varier` : `Date à quelques jours près${spread}`;
}

/** A deadline below the 80 % reliability bar: listed muted, its reason in the tooltip, never highlighted. */
export function isDoubtful(item: Pick<ScheduleItem, 'confidence'>): boolean {
	return item.confidence === 'faible';
}

const CADENCE_WORDS: Readonly<Record<Cadence, string>> = { hebdomadaire: 'hebdomadaire', mensuelle: 'mensuelle', trimestrielle: 'trimestrielle', annuelle: 'annuelle' };

/**
 * Occurrences of the recurring direct debits between `from` and `to` (both included), on business
 * days. With its last occurrence known, a series also gives that occurrence when it falls inside
 * (`done`), and each expected date gone by on statements that run `OVERDUE_GRACE` days past it
 * without the debit comes out `overdue`, whatever `from`, instead of being skipped.
 */
export function recurringItems(sources: readonly RecurringSource[], from: string, to: string, dataEnd = ''): ScheduleItem[] {
	const out: ScheduleItem[] = [];
	for (const r of sources) {
		const doubt = recurringDoubt(r);
		const base = { kind: r.tax ? ('tax' as const) : r.loan ? ('loan' as const) : ('debit' as const), ...(r.categoryId ? { categoryId: r.categoryId } : {}), label: r.label, detail: CADENCE_WORDS[r.cadence], amount: r.amount, href: '/budget', confidence: r.confidence, ...(doubt ? { doubt } : {}), series: `debit:${r.key}`, cadence: r.cadence, ...(r.lastDate ? { seen: { amount: r.lastAmount ?? r.amount, date: r.lastDate, count: r.occurrences ?? 0 } } : {}) };
		if (r.lastDate && r.lastDate >= from && r.lastDate <= to) out.push({ id: `debit:${r.key}:${r.lastDate}`, date: r.lastDate, ...base, done: true });
		for (let k = r.lastDate ? 1 : 0; k < 600; k++) {
			const date = r.lastDate ? seriesDate(r.lastDate, r.usualDay, r.cadence, k) : seriesDate(r.nextDate, undefined, r.cadence, k);
			if (date > to) break;
			const overdue = !!r.lastDate && !!dataEnd && addDays(date, OVERDUE_GRACE) <= dataEnd;
			if (date < from && !overdue) continue;
			out.push({ id: `debit:${r.key}:${date}`, date, ...base, ...(overdue ? { overdue: true } : {}) });
		}
	}
	return out;
}

export interface LoanSource {
	accountId: string;
	label: string;
	/** Monthly instalment (€). */
	payment: number;
	/** Date of the last instalment seen on the statements. */
	lastPaymentDate: string | null;
	/** Usual day of the month of the instalments (the day of the last one when not given). */
	day?: number;
	/** Month of the last instalment (AAAA-MM). */
	endMonth: string | null;
}

const monthYear = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Monthly instalments up to the loan's last one, plus the last instalment itself; the last one seen when it falls inside (`done`). */
export function loanItems(loans: readonly LoanSource[], from: string, to: string): ScheduleItem[] {
	const out: ScheduleItem[] = [];
	for (const l of loans) {
		const day = l.day ?? Number(l.lastPaymentDate?.slice(8, 10) ?? 5);
		const lastDay = l.endMonth ? nextBusinessDay(dayOfMonth(l.endMonth, day)) : null;
		const base = { kind: 'loan' as const, href: '/patrimoine', sensitive: true, series: `loan:${l.accountId}`, cadence: 'mensuelle' as const, ...(l.endMonth ? { detail: `fin en ${monthYear(l.endMonth)}` } : {}) };
		if (l.lastPaymentDate && l.payment > 0) {
			for (let k = 0; k < 600; k++) {
				const date = k === 0 ? l.lastPaymentDate : seriesDate(l.lastPaymentDate, day, 'mensuelle', k);
				if (date > to || (l.endMonth && date.slice(0, 7) > l.endMonth)) break;
				if (date < from) continue;
				const final = lastDay !== null && date.slice(0, 7) === l.endMonth;
				out.push({ id: `loan:${l.accountId}:${date}`, date, ...base, label: final ? `Dernière échéance · ${l.label}` : `Échéance · ${l.label}`, amount: l.payment, ...(final ? { final: true } : {}), ...(k === 0 ? { done: true } : {}) });
			}
		}
		if (lastDay && lastDay >= from && lastDay <= to && !out.some((i) => i.series === base.series && i.date.slice(0, 7) === l.endMonth)) {
			out.push({ id: `loan:${l.accountId}:${lastDay}`, date: lastDay, ...base, label: `Dernière échéance · ${l.label}`, detail: 'fin estimée du crédit', ...(l.payment > 0 ? { amount: l.payment } : {}), final: true });
		}
	}
	return out;
}

export interface TaxSource {
	year: number;
	remaining?: number;
	remainingDueDate?: string;
}

/** Balances left to pay on the tax notices. */
export function taxItems(notices: readonly TaxSource[], from: string, to: string): ScheduleItem[] {
	return notices
		.filter((n) => n.remainingDueDate && n.remaining && n.remaining > 0 && n.remainingDueDate >= from && n.remainingDueDate <= to)
		.map((n) => ({ id: `tax:${n.year}`, date: n.remainingDueDate!, kind: 'tax' as const, label: `Solde de l'impôt sur les revenus ${n.year}`, detail: "avis d'impôt", amount: n.remaining!, href: '/patrimoine' }));
}

export interface TaxEstimateSource {
	/** Income year. */
	year: number;
	/** Estimated tax − withholding: > 0 to pay. */
	balance: number;
	/** Debits it is paid in: four above the instalment threshold, one below. */
	instalments: number;
}

/** Usual day of the settlement debits (a weekend pushes it a day or two). */
const SETTLEMENT_DAY = 25;

/** First month of the settlement, the year after the income. */
const SETTLEMENT_FIRST_MONTH = 9;

/**
 * Settlement of the income tax as the Impôt page estimates it, for the years without a notice yet
 * and until it starts (1 September of the next year): four debits from September to December, or
 * one in September. A refund or a zero balance lists nothing; the notice then takes over (taxItems).
 */
export function taxEstimateItems(estimates: readonly TaxEstimateSource[], today: string, from: string, to: string): ScheduleItem[] {
	const out: ScheduleItem[] = [];
	for (const e of estimates) {
		const count = Math.max(1, Math.round(e.instalments));
		if (!(e.balance > 0) || today >= `${e.year + 1}-09-01`) continue;
		const amount = Math.round((e.balance / count) * 100) / 100;
		for (let k = 0; k < count; k++) {
			const date = `${e.year + 1}-${String(SETTLEMENT_FIRST_MONTH + k).padStart(2, '0')}-${SETTLEMENT_DAY}`;
			if (date < from || date > to) continue;
			out.push({
				id: `tax-estimate:${e.year}:${k + 1}`,
				date,
				kind: 'tax',
				label: `Solde estimé de l'impôt sur les revenus ${e.year}`,
				detail: count > 1 ? `${k + 1}/${count}, vers le ${SETTLEMENT_DAY}` : `vers le ${SETTLEMENT_DAY}`,
				amount,
				href: '/impot',
				estimate: `≈ d’après la page Impôt : impôt ${e.year} estimé moins le prélèvement à la source${count > 1 ? `, en ${count} fois` : ''} ; le montant exact arrive avec l’avis de l’été ${e.year + 1}`,
				...(k === count - 1 && count > 1 ? { final: true } : {})
			});
		}
	}
	return out;
}

export interface CarSource {
	id: string;
	name: string;
	milestones: readonly { id: string; label: string; date: string | null; detail: string }[];
}

/** Roadworthiness test, mileage milestones and warranty end (the insurance anniversary is left out: its date is not the contract's). */
export function carItems(cars: readonly CarSource[], from: string, to: string): ScheduleItem[] {
	const out: ScheduleItem[] = [];
	for (const c of cars) {
		for (const m of c.milestones) {
			if (!m.date || m.date < from || m.date > to) continue;
			out.push({ id: `car:${c.id}:${m.id}`, date: m.date, kind: 'car', label: `${m.label} · ${c.name}`, detail: m.detail, href: '/voiture' });
		}
	}
	return out;
}

export interface SavingsSource {
	fund: string;
	/** ISO date, 'retraite' or 'inconnue'. */
	availableAt: string;
	amount: number;
}

/** Employee savings becoming available, one item per release date. */
export function savingsItems(holdings: readonly SavingsSource[], from: string, to: string): ScheduleItem[] {
	const byDate = new Map<string, { amount: number; funds: string[] }>();
	for (const h of holdings) {
		if (!/^\d{4}-\d{2}-\d{2}$/.test(h.availableAt) || h.availableAt < from || h.availableAt > to) continue;
		const g = byDate.get(h.availableAt) ?? { amount: 0, funds: [] };
		g.amount += h.amount;
		g.funds.push(h.fund);
		byDate.set(h.availableAt, g);
	}
	return [...byDate].map(([date, g]) => ({ id: `savings:${date}`, date, kind: 'savings' as const, label: 'Épargne salariale disponible', detail: g.funds.join(', '), amount: Math.round(g.amount * 100) / 100, href: '/patrimoine', sensitive: true }));
}

export interface GoalSource {
	id: string;
	name: string;
	targetDate?: string;
	targetAmount: number;
	currentAmount: number;
}

/** Target dates of the savings goals not reached yet. */
export function goalItems(goals: readonly GoalSource[], from: string, to: string): ScheduleItem[] {
	return goals
		.filter((g) => g.targetDate && g.targetDate >= from && g.targetDate <= to && g.currentAmount < g.targetAmount)
		.map((g) => ({ id: `goal:${g.id}`, date: g.targetDate!, kind: 'goal' as const, label: `Objectif · ${g.name}`, detail: 'date visée', amount: Math.round((g.targetAmount - g.currentAmount) * 100) / 100, href: '/budget', sensitive: true }));
}

/** Expected instalment of a payment in several times (quick entry waiting for the bank debit). */
export interface InstalmentSource {
	key: string;
	date: string;
	label: string;
	amount: number;
	n: number;
	of: number;
	categoryId: CategoryId;
}

/** Next instalments of the payments in several times, under their budget category. */
export function instalmentItems(list: readonly InstalmentSource[], from: string, to: string): ScheduleItem[] {
	return list
		.filter((i) => i.date >= from && i.date <= to)
		.map((i) => ({ id: `instalment:${i.key}`, date: i.date, kind: 'debit' as const, categoryId: i.categoryId, label: `${i.label} · ${i.n}/${i.of}`, detail: `paiement en ${i.of} fois`, amount: i.amount, href: '/transactions', series: `instalment:${i.label}:${i.of}`, ...(i.n === i.of ? { final: true } : {}) }));
}

/** Subcategories of variable spending: never a deadline, even when a debit looks regular (toll badge, fuel card…). */
export const VARIABLE_SUBS: ReadonlySet<string> = new Set(['peages-parkings', 'carburant', 'courses', 'restaurants', 'petits-commercants', 'vtc-taxi', 'transports-commun', 'shopping', 'pharmacie']);

export interface RentSource {
	/** Usual monthly rent (€) and day of the month it is paid. */
	amount: number;
	day: number;
}

/**
 * Rent read from the « Loyer & charges » payments of the last three complete months (whatever the
 * label, which often changes every month): the median monthly total and the usual day, when at
 * least two of those months have a payment. Null otherwise.
 */
export function rentSource(payments: readonly { date: string; amount: number }[], today: string): RentSource | null {
	const months = [1, 2, 3].map((k) => addMonths(`${today.slice(0, 7)}-01`, -k).slice(0, 7));
	const byMonth = new Map<string, { total: number; day: number; biggest: number }>();
	for (const p of payments) {
		const m = p.date.slice(0, 7);
		if (!months.includes(m) || !(p.amount > 0)) continue;
		const g = byMonth.get(m) ?? { total: 0, day: 1, biggest: 0 };
		g.total += p.amount;
		if (p.amount > g.biggest) {
			g.biggest = p.amount;
			g.day = Number(p.date.slice(8, 10));
		}
		byMonth.set(m, g);
	}
	if (byMonth.size < 2) return null;
	const med = (v: number[]) => {
		const s = [...v].sort((a, b) => a - b);
		return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
	};
	const groups = [...byMonth.values()];
	return { amount: Math.round(med(groups.map((g) => g.total)) * 100) / 100, day: Math.round(med(groups.map((g) => g.day))) };
}

/** Monthly rent from the next usual day on, on business days (the current month only while its day is still ahead). */
export function rentItems(rent: RentSource | null, from: string, to: string): ScheduleItem[] {
	if (!rent) return [];
	const out: ScheduleItem[] = [];
	for (let k = 0; k < 24; k++) {
		const date = nextBusinessDay(dayOfMonth(addMonths(`${from.slice(0, 7)}-01`, k).slice(0, 7), rent.day));
		if (date > to) break;
		if (date < from) continue;
		out.push({ id: `rent:${date}`, date, kind: 'debit', categoryId: 'logement', label: 'Loyer', detail: 'loyer & charges, médiane des 3 derniers mois', amount: rent.amount, href: '/budget', series: 'rent', cadence: 'mensuelle' });
	}
	return out;
}

/** Same payment seen twice: a detected direct debit that is really a loan instalment or a tax payment. */
export function sameAmountNearDate(a: ScheduleItem, b: ScheduleItem): boolean {
	if (a.amount === undefined || b.amount === undefined) return false;
	return Math.abs(a.amount - b.amount) <= Math.max(1, 0.02 * b.amount) && Math.abs(daysBetween(a.date, b.date)) <= 4;
}

export interface TaxAside {
	month: string;
	date: string;
	/** Income year it is set aside for. */
	year: number;
	amount: number;
}

const TAX_ASIDE_PREFIX = 'tax-aside:';

/** Money set aside for the income tax, listed as done: already gone, never counted again in a forecast. */
export function taxAsideItems(list: readonly TaxAside[], from: string, to: string): ScheduleItem[] {
	return list
		.filter((e) => e.date >= from && e.date <= to)
		.map((e) => ({ id: `${TAX_ASIDE_PREFIX}${e.month}`, date: e.date, kind: 'debit' as const, categoryId: 'impots' as const, label: 'Mis de côté pour l’impôt', detail: `revenus ${e.year}, coché dans À faire ce mois`, amount: e.amount, href: '/impot', done: true }));
}

/**
 * Merged schedule between `from` and `to`: one item per id, a detected direct debit dropped when a
 * more precise source (loan instalment, tax balance, rent, expected instalment of a payment in
 * several times) has the same amount within 4 days; late debits kept whatever their date; sorted by
 * date, then kind, then label. A precise twin due before the reference day `ref` (today, which may
 * lie after `from`) takes the detected debit's date, so it is never lost in the past while the bank
 * has not booked it yet.
 */
export function buildSchedule(parts: readonly (readonly ScheduleItem[])[], from: string, to: string, ref: string = from): ScheduleItem[] {
	const lead = addDays(from, -5);
	const byId = new Map<string, ScheduleItem>();
	for (const item of parts.flat()) if ((item.date >= lead || item.overdue) && item.date <= to && !byId.has(item.id)) byId.set(item.id, item);
	const all = [...byId.values()];
	const precise = all.filter((i) => (i.kind === 'loan' || i.kind === 'tax' || i.id.startsWith('rent:') || i.id.startsWith('instalment:')) && !i.id.startsWith('debit:'));
	const kept: ScheduleItem[] = [];
	const moved = new Map<string, ScheduleItem>();
	for (const i of all) {
		if (!i.id.startsWith('debit:') || (i.date < from && !i.overdue)) continue;
		const twin = precise.find((p) => sameAmountNearDate(i, p));
		if (!twin) kept.push(i);
		else if (twin.date < ref && !i.overdue && !moved.has(twin.id)) moved.set(twin.id, { ...twin, date: i.date, ...(i.done ? { done: true } : {}) });
	}
	for (const i of all) {
		if (i.id.startsWith('debit:')) continue;
		const shifted = moved.get(i.id);
		if (shifted) kept.push(shifted);
		else if (i.date >= from) kept.push(i);
	}
	return kept.sort((a, b) => a.date.localeCompare(b.date) || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.label.localeCompare(b.label, 'fr'));
}

/** Total of the known amounts of a list (a tentative hint never counts). */
export function scheduleTotal(items: readonly ScheduleItem[]): number {
	return Math.round(items.reduce((s, i) => s + (i.tentative ? 0 : (i.amount ?? 0)), 0) * 100) / 100;
}

/** Kinds that leave the current account this month: direct debits, loan instalments, taxes, the car. */
const MONTH_DUE_KINDS: ReadonlySet<ScheduleKind> = new Set(['debit', 'loan', 'tax', 'car']);

/**
 * Deadlines from `from` to the end of its month with a known amount (Budget « À venir d'ici fin de
 * mois »): the doubtful ones stay out (below the 80 % reliability bar), savings and goals too.
 */
export function dueByMonthEnd(items: readonly ScheduleItem[], from: string, end = dayOfMonth(from.slice(0, 7), 31)): ScheduleItem[] {
	return items.filter((i) => MONTH_DUE_KINDS.has(i.kind) && i.amount !== undefined && i.date >= from && i.date <= end && !isDoubtful(i) && !i.id.startsWith(TAX_ASIDE_PREFIX));
}

/** Money landing on the account: the pay, a refunded settlement. */
export function isInflow(item: Pick<ScheduleItem, 'kind'>): boolean {
	return item.kind === 'income';
}

/** Money leaving the account: direct debits, loan instalments, taxes (goals and savings releases are not charges). */
export function isOutflow(item: ScheduleItem): boolean {
	return item.kind === 'debit' || item.kind === 'loan' || item.kind === 'tax';
}

/**
 * Fixed charges brought back to one month: each commitment that repeats (direct debit, rent, loan)
 * counted once at its monthly equivalent, in total and per group. Payments in several times and
 * one-off deadlines are no fixed charge, nor a tentative new subscription.
 */
export function monthlyCharges(items: readonly ScheduleItem[]): { total: number; byGroup: Map<ScheduleGroup, number> } {
	const seen = new Set<string>();
	const byGroup = new Map<ScheduleGroup, number>();
	let total = 0;
	for (const i of items) {
		if (!i.series || !i.cadence || i.amount === undefined || i.tentative || !isOutflow(i) || seen.has(i.series)) continue;
		seen.add(i.series);
		const monthly = monthlyEquivalent(i.amount, i.cadence);
		total += monthly;
		byGroup.set(scheduleGroup(i), (byGroup.get(scheduleGroup(i)) ?? 0) + monthly);
	}
	for (const [g, v] of byGroup) byGroup.set(g, Math.round(v * 100) / 100);
	return { total: Math.round(total * 100) / 100, byGroup };
}

/** What a detected direct debit did lately, read from its occurrences. */
export interface SeriesFact {
	series: string;
	label: string;
	kind: ScheduleKind;
	categoryId?: CategoryId;
	cadence: Cadence;
	amount: number;
	firstDate: string;
	lastDate: string;
	occurrences: number;
	/** Still expected (at most one cycle missed). */
	active: boolean;
	priceStep?: { from: number; to: number; since: string } | null;
}

export type ChangeKind = 'overdue' | 'price' | 'new' | 'ended' | 'end' | 'yearly' | 'quarterly' | 'oneoff';

export interface ScheduleChange {
	kind: ChangeKind;
	item: ScheduleItem;
	/** Former price of a price change. */
	was?: number;
	/** Following dates of a quarterly or yearly deadline inside the window (listed once, at its first date). */
	later?: string[];
}

/** A direct debit first seen within about three months is « nouveau », whatever its cadence. */
const NEW_WITHIN_DAYS = 3 * cadenceDays('mensuelle') + 5;

/**
 * « Nouveau » series: first seen within NEW_WITHIN_DAYS of `from`. Never a quarterly or yearly one:
 * detected from its third occurrence, it has been running for months.
 */
export function isNewSeries(f: Pick<SeriesFact, 'cadence' | 'firstDate'>, from: string): boolean {
	return f.cadence !== 'trimestrielle' && f.cadence !== 'annuelle' && daysBetween(f.firstDate, from) <= NEW_WITHIN_DAYS;
}

const CHANGE_RANK: Readonly<Record<ChangeKind, number>> = { overdue: 0, ended: 1, price: 2, new: 3, end: 4, yearly: 4, quarterly: 4, oneoff: 4 };

/**
 * « Ce qui change » between `from` and `to`: everything that breaks the usual month. From the
 * deadlines: late debits, last instalments, yearly and quarterly ones, one-off deadlines (tax
 * balance, car, savings, goals), a quarterly or yearly series once at its next date. From the
 * recent life of the direct debits: a price step seen twice within two cycles, a new one (first
 * seen within about three months, `isNewSeries`), one no longer debited (two cycles missed, for
 * two more months). Late first, then the past events, then by date.
 */
export function scheduleChanges(items: readonly ScheduleItem[], facts: readonly SeriesFact[], from: string, to: string): ScheduleChange[] {
	const out: ScheduleChange[] = [];
	for (const item of items) {
		if (item.done || item.date > to) continue;
		if (item.overdue) out.push({ kind: 'overdue', item });
		else if (item.date < from) continue;
		else if (item.final) out.push({ kind: 'end', item });
		else if (item.cadence === 'annuelle' || item.cadence === 'trimestrielle') {
			const first = out.find((c) => (c.kind === 'yearly' || c.kind === 'quarterly') && c.item.series === item.series);
			if (first) first.later = [...(first.later ?? []), item.date];
			else out.push({ kind: item.cadence === 'annuelle' ? 'yearly' : 'quarterly', item });
		}
		else if (!item.series) out.push({ kind: 'oneoff', item });
	}
	for (const f of facts) {
		const days = cadenceDays(f.cadence);
		const base = { kind: f.kind, ...(f.categoryId ? { categoryId: f.categoryId } : {}), label: f.label, amount: f.amount, href: '/budget', series: f.series, cadence: f.cadence, seen: { amount: f.amount, date: f.lastDate, count: f.occurrences } };
		if (!f.active) {
			if (daysBetween(f.lastDate, from) <= 2 * days + 63) out.push({ kind: 'ended', item: { id: `ended:${f.series}`, date: f.lastDate, ...base } });
		} else if (isNewSeries(f, from)) {
			out.push({ kind: 'new', item: { id: `new:${f.series}`, date: f.firstDate, ...base } });
		} else if (f.priceStep && daysBetween(f.priceStep.since, from) <= 2 * days + 5) {
			out.push({ kind: 'price', item: { id: `price:${f.series}`, date: f.priceStep.since, ...base, amount: f.priceStep.to }, was: f.priceStep.from });
		}
	}
	const past = (c: ScheduleChange) => (c.kind === 'ended' || c.kind === 'price' || c.kind === 'new' ? 0 : 1);
	return out.sort((a, b) => (a.kind === 'overdue' ? 0 : 1) - (b.kind === 'overdue' ? 0 : 1) || past(a) - past(b) || a.item.date.localeCompare(b.item.date) || CHANGE_RANK[a.kind] - CHANGE_RANK[b.kind] || a.item.label.localeCompare(b.item.label, 'fr'));
}
