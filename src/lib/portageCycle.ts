import type { Transaction } from './types';
import { addDays, daysBetween } from './schedule';
import { endOfMonth, netSalary, SALARY_LABEL, salaryTransfer, shiftPortageMonth, type MatchedLine, type PortageData, type Payslip } from './portage';

/**
 * « Le cycle du mois » (pure, testable): where a portage month stands, in four stations — days
 * worked (activity statement), payslip, salary transfer on the bank statement, expense report paid back with the next salary.
 * Each station is done, waiting or to do (an import or a purchase to confirm); a month without an
 * expense report has nothing to pay back. Dates the documents do not give yet are estimated from
 * the last payslip's payment day. Also: the page's to-dos and the next transfer expected.
 */

export type StationId = 'jours' | 'paie' | 'virement' | 'frais';
export type StationStatus = 'done' | 'waiting' | 'todo' | 'none';

export interface CycleStation {
	id: StationId;
	status: StationStatus;
	/** The date that matters: paid, received, expected (`estimated` when no document gives it). */
	date?: string;
	estimated?: boolean;
	amount?: number;
	days?: number;
	/** Expense lines to confirm or not found. */
	count?: number;
	/** Expense report number, for the « to confirm » station. */
	numero?: string;
	/** Date the activity statement or the bank statement goes up to. */
	asOf?: string;
	/** The month is not over yet. */
	running?: boolean;
}

export interface PortageCycle {
	month: string;
	stations: CycleStation[];
}

export type TodoAction = { kind: 'import' } | { kind: 'note'; numero: string };

export interface PortageTodo {
	id: string;
	kind: 'import' | 'confirm' | 'transfer';
	month: string;
	/** Missing documents (import), lines to confirm and lines not found (confirm). */
	payslip?: boolean;
	statement?: boolean;
	toConfirm?: number;
	missing?: number;
	date?: string;
	asOf?: string;
	action?: TodoAction;
}

export interface NextTransfer {
	month: string;
	date: string;
	estimated: boolean;
	/** Net paid when the payslip is known. */
	amount?: number;
	/** Expense report paid back with it. */
	frais: number;
	/** The date is past and the bank statement does not show it. */
	late: boolean;
}

const monthIndex = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7));
const OWN_SOURCES = new Set(['portage', 'manual', 'cash']);

/** Last day the bank statements go up to (computed and typed entries left out), null without any. */
export function bankDate(txs: readonly Transaction[]): string | null {
	let last: string | null = null;
	for (const t of txs) if (t.booking_date && !OWN_SOURCES.has(t.source ?? '') && (!last || t.booking_date > last)) last = t.booking_date;
	return last;
}

/**
 * Days between a payslip's payment date and the day its transfer reached the bank, from the latest
 * payslip whose transfer is found (0 to 10 days; 0 when none is found yet).
 */
export function bankDelay(data: PortageData, txs: readonly Transaction[]): number {
	const paid = [...data.paies].filter((p) => p.datePaiement).sort((a, b) => b.mois.localeCompare(a.mois));
	for (const p of paid) {
		const t = salaryTransfer(p, txs, data.paies);
		if (t?.booking_date) return Math.min(10, Math.max(0, daysBetween(p.datePaiement!, t.booking_date)));
	}
	return 0;
}

/**
 * Day a month's salary reaches the bank: its payslip's payment date, else the last payslip's gap to
 * the end of the month (else the end of the month), shifted by the delay the bank showed so far.
 */
export function expectedPayDate(data: PortageData, month: string, txs: readonly Transaction[] = []): string {
	const own = data.paies.find((p) => p.mois === month)?.datePaiement;
	const last = [...data.paies].filter((p) => p.datePaiement).sort((a, b) => a.mois.localeCompare(b.mois)).at(-1);
	const offset = last?.datePaiement ? daysBetween(endOfMonth(last.mois), last.datePaiement) : 0;
	return addDays(own ?? addDays(endOfMonth(month), offset), bankDelay(data, txs));
}

/** A transfer date is estimated unless the payslip gives it and the bank pays on that very day. */
function estimatedDate(data: PortageData, txs: readonly Transaction[], month: string): boolean {
	return !data.paies.find((p) => p.mois === month)?.datePaiement || bankDelay(data, txs) > 0;
}

/** Smallest credit that can be a salary: half the latest net paid (perks and refunds from the umbrella company stay out). */
function salaryFloor(data: PortageData): number {
	const last = [...data.paies].sort((a, b) => a.mois.localeCompare(b.mois)).at(-1);
	return last ? last.netPaye / 2 : 0;
}

/** A transfer is late once the bank statement goes three days past its expected day without it. */
export function isLate(date: string, bank: string | null | undefined): boolean {
	return !!bank && bank > addDays(date, 3);
}

/** Salary credits on the bank statement: umbrella-company credits of at least `floor`. */
function salaryCredits(txs: readonly Transaction[], floor: number): Transaction[] {
	return txs.filter((t) => t.source !== 'portage' && t.credit_debit_indicator === 'CRDT' && t.booking_date && SALARY_LABEL.test(t.remittance_information.join(' ')) && Number(t.transaction_amount.amount) >= floor);
}

/** The month's salary on the bank statement: the payslip's exact amount, else an umbrella-company credit near the expected day that no payslip claims. */
export function receivedFor(data: PortageData, txs: readonly Transaction[], month: string): Transaction | undefined {
	const p = data.paies.find((x) => x.mois === month);
	if (p) return salaryTransfer(p, txs, data.paies);
	const claimed = new Set(data.paies.map((x) => salaryTransfer(x, txs, data.paies)).filter(Boolean));
	const expected = expectedPayDate(data, month, txs);
	return salaryCredits(txs, salaryFloor(data))
		.filter((t) => !claimed.has(t))
		.find((t) => {
			const gap = daysBetween(expected, t.booking_date);
			return gap >= -12 && gap <= 20;
		});
}

/** Months of the portage the documents know, oldest first. */
function knownMonths(data: PortageData): string[] {
	return [...new Set([...(data.compte?.mois.filter((m) => (m.ca ?? 0) > 0 || m.jours !== undefined).map((m) => m.mois) ?? []), ...data.paies.map((p) => p.mois), ...data.notes.map((n) => n.mois)])].sort();
}

/** Month the cycle opens on: the last finished month while the contract runs (or the newest month a document gives), the last one with a document once it stopped. */
export function cycleMonth(data: PortageData, today: string): string | null {
	const months = knownMonths(data);
	const last = months.at(-1);
	if (!last) return null;
	const previous = shiftPortageMonth(today.slice(0, 7), -1);
	const lastPayslip = [...data.paies].sort((a, b) => a.mois.localeCompare(b.mois)).at(-1)?.mois ?? last;
	if (monthIndex(previous) - monthIndex(lastPayslip) >= 3) return last;
	return previous > last ? previous : last;
}

/** Months the cycle can show: from the first portage month to the default one. */
export function cycleMonths(data: PortageData, today: string): string[] {
	const first = knownMonths(data)[0];
	const end = cycleMonth(data, today);
	if (!first || !end) return [];
	const out: string[] = [];
	for (let m = first; m <= end; m = shiftPortageMonth(m, 1)) out.push(m);
	return out;
}

/** Lines still to confirm (probable) and lines whose purchase is not found. */
export const tally = (lines: readonly MatchedLine[]) => ({ toConfirm: lines.filter((r) => r.etat === 'probable').length, missing: lines.filter((r) => r.etat === 'introuvable').length });

export function portageCycle(data: PortageData, txs: readonly Transaction[], matches: ReadonlyMap<string, MatchedLine[]>, month: string, today: string): PortageCycle {
	const ended = today > endOfMonth(month);
	const expected = expectedPayDate(data, month, txs);
	const due = today > expected;
	const a = data.compte?.mois.find((m) => m.mois === month);
	const p = data.paies.find((x) => x.mois === month);
	const received = receivedFor(data, txs, month);
	const bank = bankDate(txs) ?? undefined;

	const jours: CycleStation =
		a && (a.jours !== undefined || (a.ca ?? 0) > 0)
			? { id: 'jours', status: 'done', ...(a.jours !== undefined ? { days: a.jours } : {}), ...(a.ca ? { amount: a.ca } : {}) }
			: !ended
				? { id: 'jours', status: 'waiting', running: true }
				: p || received || due
					? { id: 'jours', status: 'todo' }
					: { id: 'jours', status: 'waiting', date: expected, estimated: true };

	const paie: CycleStation = p
		? { id: 'paie', status: 'done', amount: netSalary(a, p)!, ...(p.datePaiement ? { date: p.datePaiement } : {}) }
		: received || (ended && due)
			? { id: 'paie', status: 'todo', date: expected, estimated: true }
			: { id: 'paie', status: 'waiting', date: expected, estimated: true };

	const virement: CycleStation = received
		? { id: 'virement', status: 'done', amount: Number(received.transaction_amount.amount), date: received.booking_date }
		: { id: 'virement', status: 'waiting', ...(p ? { amount: p.netPaye } : {}), date: expected, estimated: estimatedDate(data, txs, month), ...(bank ? { asOf: bank } : {}) };

	const note = data.notes.find((n) => n.mois === month);
	let frais: CycleStation = { id: 'frais', status: 'none' };
	if (note) {
		const t = tally(matches.get(note.numero) ?? []);
		const next = shiftPortageMonth(month, 1);
		const payback = receivedFor(data, txs, next);
		const nextPayslip = data.paies.find((x) => x.mois === next);
		frais =
			t.toConfirm + t.missing > 0
				? { id: 'frais', status: 'todo', count: t.toConfirm + t.missing, numero: note.numero, amount: note.total }
				: payback && nextPayslip
					? { id: 'frais', status: 'done', amount: note.total, date: payback.booking_date }
					: { id: 'frais', status: 'waiting', amount: note.total, date: expectedPayDate(data, next, txs), estimated: estimatedDate(data, txs, next) };
	}
	return { month, stations: [jours, paie, virement, frais] };
}

/**
 * Up to `max` things to do, the most pressing first: documents of a past month to import, expense
 * lines to confirm (or whose purchase is not found), a salary the bank statement should already
 * show (its statement goes three days past the payment date) but does not.
 */
export function portageTodos(data: PortageData, txs: readonly Transaction[], matches: ReadonlyMap<string, MatchedLine[]>, today: string, max = 3): PortageTodo[] {
	const out: PortageTodo[] = [];
	const firstPayslip = [...data.paies].sort((a, b) => a.mois.localeCompare(b.mois))[0]?.mois;
	for (const month of [...cycleMonths(data, today)].reverse()) {
		if (!firstPayslip || month < firstPayslip) break;
		const st = portageCycle(data, txs, matches, month, today).stations;
		const payslip = st.find((s) => s.id === 'paie')!.status === 'todo';
		const statement = st.find((s) => s.id === 'jours')!.status === 'todo';
		if (payslip || statement) out.push({ id: `import-${month}`, kind: 'import', month, payslip, statement, action: { kind: 'import' } });
	}
	for (const note of [...data.notes].sort((a, b) => a.mois.localeCompare(b.mois))) {
		const t = tally(matches.get(note.numero) ?? []);
		if (t.toConfirm + t.missing > 0) out.push({ id: `note-${note.numero}`, kind: 'confirm', month: note.mois, toConfirm: t.toConfirm, missing: t.missing, action: { kind: 'note', numero: note.numero } });
	}
	const bank = bankDate(txs);
	for (const p of pendingPayslips(data, txs)) {
		const date = expectedPayDate(data, p.mois, txs);
		if (bank && isLate(date, bank)) out.push({ id: `transfer-${p.mois}`, kind: 'transfer', month: p.mois, date, asOf: bank });
	}
	return out.slice(0, max);
}

/**
 * Payslips whose transfer is still awaited: those after the latest one found on the bank statement,
 * or the latest payslip alone when none is found. An old payslip whose transfer was never matched
 * (a label or an amount the bank wrote differently) never pins the next transfer nor a to-do.
 */
export function pendingPayslips(data: PortageData, txs: readonly Transaction[]): Payslip[] {
	const sorted = [...data.paies].sort((a, b) => a.mois.localeCompare(b.mois));
	const lastPaid = sorted.findLastIndex((p) => !!salaryTransfer(p, txs, data.paies));
	return lastPaid >= 0 ? sorted.slice(lastPaid + 1) : sorted.slice(-1);
}

/** The next salary transfer: the oldest payslip still awaited (`pendingPayslips`), else the month after the last salary known (date estimated, amount unknown). */
export function nextTransfer(data: PortageData, txs: readonly Transaction[], today: string): NextTransfer | null {
	if (!data.paies.length) return null;
	const bank = bankDate(txs);
	const fraisOf = (month: string) => data.notes.find((n) => n.mois === shiftPortageMonth(month, -1))?.total ?? 0;
	const pending = pendingPayslips(data, txs)[0];
	if (pending) {
		const date = expectedPayDate(data, pending.mois, txs);
		return { month: pending.mois, date, estimated: estimatedDate(data, txs, pending.mois), amount: pending.netPaye, frais: Math.abs(pending.rembFrais), late: today > date && isLate(date, bank) };
	}
	let month = shiftPortageMonth([...data.paies].sort((a, b) => a.mois.localeCompare(b.mois)).at(-1)!.mois, 1);
	while (month <= today.slice(0, 7) && receivedFor(data, txs, month)) month = shiftPortageMonth(month, 1);
	const date = expectedPayDate(data, month, txs);
	return { month, date, estimated: true, frais: fraisOf(month), late: today > date && isLate(date, bank) };
}
