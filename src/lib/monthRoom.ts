import type { ActivityMonth } from './portage';
import { PLANS, type PlanId, type PlanQuote } from './savingsPlan';
import { WAWASHI_FEE_RATE } from './wawashi';

/**
 * What a month of portage turnover leaves for the pay (#433): the turnover expected (days worked
 * at the daily rate), less what the umbrella company takes before the salary — management fee,
 * activity charges, reserve — at the shares of the newest statement, less the vouchers asked for
 * that month, the Wawashi claims charged with them and the expense claims of the month before,
 * paid back with the pay (#439). A savings plan match comes out of what is left.
 */

/** Shares of the turnover taken before the salary, read on one activity statement month. */
export interface MonthRates {
	/** Month they were read on (AAAA-MM). */
	month: string;
	fees: number;
	charges: number;
	reserve: number;
}

/** The shares of a statement month; null without a turnover. */
export function monthRates(m: ActivityMonth | undefined): MonthRates | null {
	const ca = Math.abs(m?.ca ?? 0);
	if (!m || !(ca > 0)) return null;
	const share = (n: number | undefined) => Math.round((Math.abs(n ?? 0) / ca) * 100000) / 100000;
	return { month: m.mois, fees: share(m.fraisGestion), charges: share(m.chargesActivite), reserve: share(m.reserve) };
}

export interface MonthRoom {
	days: number;
	dailyRate: number;
	turnover: number;
	fees: number;
	charges: number;
	reserve: number;
	vouchers: number;
	/** Wawashi claims charged on the « chèques » line, and their fee. */
	wawashi: number;
	wawashiFee: number;
	/** Expense claims of the month before, paid back with this pay out of the same turnover. */
	expenses: number;
	/** Left for the salary cost and a match: the turnover less everything above. */
	available: number;
}

/** What the activity account takes on top of the usual shares and the vouchers typed (€). */
export interface MonthExtras {
	wawashi?: number;
	expenses?: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The month's turnover and what is left of it once fees, charges, reserve, vouchers, Wawashi claims and expense claims are taken. */
export function monthRoom(days: number, dailyRate: number, rates: MonthRates, vouchers = 0, extras: MonthExtras = {}): MonthRoom {
	const turnover = r2(Math.max(0, days) * Math.max(0, dailyRate));
	const fees = r2(turnover * rates.fees);
	const charges = r2(turnover * rates.charges);
	const reserve = r2(turnover * rates.reserve);
	const taken = Math.max(0, vouchers);
	const wawashi = r2(Math.max(0, extras.wawashi ?? 0));
	const wawashiFee = r2(wawashi * WAWASHI_FEE_RATE);
	const expenses = r2(Math.max(0, extras.expenses ?? 0));
	return { days, dailyRate, turnover, fees, charges, reserve, vouchers: taken, wawashi, wawashiFee, expenses, available: r2(Math.max(0, turnover - fees - charges - reserve - taken - wawashi - wawashiFee - expenses)) };
}

/** Month before `month` (AAAA-MM). */
export function monthBefore(month: string): string {
	const [y, m] = month.split('-').map(Number) as [number, number];
	return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/**
 * Expense claims a pay gives back: the reports of the month before it (the statement's
 * « remboursement de frais » of a month is the total of the reports of the previous one).
 */
export function expensesPaidWith(reports: readonly { mois: string; total: number }[], payMonth: string): { month: string; total: number; count: number } {
	const month = monthBefore(payMonth);
	const mine = reports.filter((r) => r.mois === month);
	return { month, total: r2(mine.reduce((sum, r) => sum + Math.max(0, r.total), 0)), count: mine.length };
}

/**
 * Wawashi claims the next « chèques » line will carry: validated or waiting for the employer, not
 * yet sent in a refund transfer (a claim is charged the month before its transfer).
 */
export function wawashiToCharge(claims: readonly { step: string; amount: number; accepted?: number }[]): { total: number; count: number } {
	const mine = claims.filter((c) => c.step === 'accepted' || c.step === 'pending' || c.step === 'unknown');
	return { total: r2(mine.reduce((sum, c) => sum + (c.accepted ?? c.amount), 0)), count: mine.length };
}

/** Share of the yearly gross pay the voluntary payments on the PEI may not exceed (%). */
export const PEI_PAY_SHARE = 25;

/** Voluntary payments on the PEI beyond 25 % of the gross pay known for the year (€), 0 within it. */
export function peiOverPay(voluntary: number, grossPay: number): number {
	return r2(Math.max(0, voluntary - (Math.max(0, grossPay) * PEI_PAY_SHARE) / 100));
}

export interface InstructionLine {
	plan: PlanId;
	quote: PlanQuote;
	/** Fund the payment goes to, as the form names it; null for the default of the plan. */
	fund: string | null;
}

/**
 * The mail giving the match instructions to the employer: one line per plan, then when the
 * voluntary payment will be wired. `money` and `month` format amounts and months for the reader.
 */
export function instructionMail(lines: readonly InstructionLine[], payMonth: string, wire: { from: string; to: string }, money: (n: number) => string, month: (m: string) => string): string {
	const total = lines.reduce((sum, l) => sum + l.quote.voluntary, 0);
	const day = (iso: string) => Number(iso.slice(8, 10));
	return [
		'Bonjour,',
		'',
		`Voici mes consignes d’abondement pour ${month(payMonth)} :`,
		...lines.map((l) => `- ${PLANS[l.plan].label} : abondement de ${money(l.quote.match)}, pour un versement volontaire de ${money(l.quote.voluntary)}${l.fund ? ` (${l.fund})` : ''}`),
		'',
		`Je ferai mon virement de ${money(total)} entre le ${day(wire.from)} et le ${day(wire.to)} ${month(wire.from.slice(0, 7))}, après vous avoir renvoyé le bulletin d’adhésion et de versement signé.`,
		'',
		'Cordialement,'
	].join('\n');
}
