import type { ScheduleItem } from './schedule';
import type { CategoryId, Transaction } from './types';
import { formatDateShort } from './format';

/**
 * Wawashi benefits (#264), pure and testable. The umbrella company funds the benefits from the
 * turnover; each claim (a spend sent with its proof) is validated by the employer, then paid back
 * by a bank transfer Wawashi calls a withdrawal. The server reads the claims and the withdrawals;
 * here they are normalised (never an IBAN), each paid claim is tied to its withdrawal, the bank
 * credit of each withdrawal is found on the statements, and what is still to be paid back gets an
 * expected day: the next withdrawal one month after the last one, plus the days the last one took
 * to reach the bank.
 */

export type ClaimState = 'accepted' | 'pending' | 'rejected' | 'unknown';

export interface WawashiClaim {
	id: string;
	/** Spend day (AAAA-MM-JJ). */
	date: string;
	createdAt: string;
	updatedAt: string;
	/** Merchant or provider. */
	name: string;
	amount: number;
	/** Amount the employer accepted, when set. */
	accepted?: number;
	/** Raw Wawashi status (PENDING_EMPLOYER_APPROVAL, ACCEPTED, REJECTED…). */
	status: string;
	/** Advantage type (HELP, HOLIDAYS…). */
	advantage: string;
	yearlyLimit?: number;
	category?: string;
}

export interface WawashiWithdrawal {
	id: string;
	createdAt: string;
	updatedAt: string;
	amount: number;
	status: string;
}

export interface WawashiSync {
	at: string;
	claims: WawashiClaim[];
	withdrawals: WawashiWithdrawal[];
}

export interface BankCredit {
	date: string;
	amount: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const idOf = (v: unknown): string | undefined => str(v) ?? (typeof v === 'number' && Number.isFinite(v) ? String(v) : undefined);
const isDay = (d: string | undefined): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d);
const DAY = 86_400_000;
const utc = (d: string) => Date.parse(`${d}T00:00:00Z`);
const dayOf = (iso: string) => iso.slice(0, 10);

export function addDays(date: string, n: number): string {
	return new Date(utc(date) + n * DAY).toISOString().slice(0, 10);
}

export function addMonths(date: string, n: number): string {
	const [y, m, d] = date.split('-').map(Number) as [number, number, number];
	const total = y * 12 + (m - 1) + n;
	const year = Math.floor(total / 12);
	const month = total % 12;
	const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
	return `${year}-${String(month + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

export const dayGap = (from: string, to: string): number => Math.round((utc(to) - utc(from)) / DAY);

/* ---------- Sign-in ---------- */

/** French mobile number as Wawashi wants it (+33 then the number without its leading 0); null when not one. */
export function normalisePhone(raw: string): string | null {
	const digits = raw.replace(/[\s.\-()]/g, '');
	const national = /^\+33\d{9}$/.test(digits) ? digits.slice(3) : /^0033\d{9}$/.test(digits) ? digits.slice(4) : /^0\d{9}$/.test(digits) ? digits.slice(1) : null;
	return national && /^[1-9]/.test(national) ? `+33${national}` : null;
}

export const isValidPin = (pin: unknown): pin is string => typeof pin === 'string' && /^\d{4}$/.test(pin);

/** Expiry (ms) read from the session token's payload; null when it carries none. */
export function tokenExpiry(token: string): number | null {
	const part = token.split('.')[1];
	if (!part) return null;
	try {
		const payload: unknown = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
		const exp = isRecord(payload) ? num(payload.exp) : undefined;
		return exp ? exp * 1000 : null;
	} catch {
		return null;
	}
}

/* ---------- Reading ---------- */

export interface Page<T> {
	items: T[];
	total: number;
}

/** One page of `GET expenses`; null when the answer is not the expected one. */
export function parseClaimsPage(body: unknown): Page<WawashiClaim> | null {
	if (!isRecord(body) || !Array.isArray(body.expenses)) return null;
	const items: WawashiClaim[] = [];
	for (const e of body.expenses) {
		if (!isRecord(e)) continue;
		const id = idOf(e.id);
		const date = str(e.date)?.slice(0, 10) ?? str(e.createdAt)?.slice(0, 10);
		const amount = num(e.amount);
		if (!id || !isDay(date) || amount === undefined) continue;
		const accepted = num(e.amountAccepted);
		const advantage = isRecord(e.advantage) ? e.advantage : {};
		const limit = num(advantage.yearlyLimit);
		const category = isRecord(e.category) ? str(e.category.name) : undefined;
		items.push({
			id,
			date,
			createdAt: str(e.createdAt) ?? date,
			updatedAt: str(e.updatedAt) ?? str(e.createdAt) ?? date,
			name: str(e.name) ?? 'Wawashi',
			amount: r2(amount),
			...(accepted !== undefined ? { accepted: r2(accepted) } : {}),
			status: str(e.status)?.toUpperCase() ?? 'UNKNOWN',
			advantage: str(advantage.type)?.toUpperCase() ?? 'OTHER',
			...(limit !== undefined && limit > 0 ? { yearlyLimit: r2(limit) } : {}),
			...(category ? { category } : {})
		});
	}
	return { items, total: num(body.total) ?? items.length };
}

/** One page of `GET transactions?type=WITHDRAWAL`: the bank details are left out. Null when the answer is not the expected one. */
export function parseWithdrawalsPage(body: unknown): Page<WawashiWithdrawal> | null {
	if (!isRecord(body) || !Array.isArray(body.transactions)) return null;
	const items: WawashiWithdrawal[] = [];
	for (const t of body.transactions) {
		if (!isRecord(t) || (t.type !== undefined && t.type !== 'WITHDRAWAL')) continue;
		const id = idOf(t.id);
		const createdAt = str(t.createdAt);
		const amount = num(t.amount);
		if (!id || !createdAt || !isDay(createdAt.slice(0, 10)) || amount === undefined) continue;
		items.push({ id, createdAt, updatedAt: str(t.updatedAt) ?? createdAt, amount: r2(Math.abs(amount)), status: str(t.status)?.toUpperCase() ?? 'UNKNOWN' });
	}
	return { items, total: num(body.total) ?? items.length };
}

/* ---------- Statuses and links ---------- */

const ACCEPTED = new Set(['ACCEPTED', 'VALIDATED', 'APPROVED', 'PAID', 'REFUNDED', 'REIMBURSED']);
const PAID = new Set(['PAID', 'REFUNDED', 'REIMBURSED']);
const REJECTED = new Set(['REJECTED', 'REFUSED', 'DECLINED', 'CANCELED', 'CANCELLED']);
const FAILED = new Set(['FAILED', 'REJECTED', 'CANCELED', 'CANCELLED', 'ERROR']);

export function claimState(status: string): ClaimState {
	if (ACCEPTED.has(status)) return 'accepted';
	if (REJECTED.has(status)) return 'rejected';
	if (status.startsWith('PENDING') || status === 'IN_REVIEW' || status === 'SUBMITTED' || status === 'TO_REVIEW') return 'pending';
	return 'unknown';
}

/** What the claim brings back: the accepted amount once set, else the amount sent. */
export const claimValue = (c: WawashiClaim): number => c.accepted ?? c.amount;

const sameInstant = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) <= 5000;
const withdrawalOk = (w: WawashiWithdrawal) => !FAILED.has(w.status);
export const withdrawalDone = (w: WawashiWithdrawal): boolean => w.status === 'COMPLETED' || w.status === 'SUCCEEDED' || w.status === 'PAID';

/**
 * Claim id → withdrawal id. Wawashi touches every claim a withdrawal pays at the instant it creates
 * it: those first. A withdrawal still short of its amount then takes the accepted claims touched
 * before it and not tied yet, oldest first, as long as they fit.
 */
export function linkClaims(claims: readonly WawashiClaim[], withdrawals: readonly WawashiWithdrawal[]): Map<string, string> {
	const links = new Map<string, string>();
	const accepted = claims.filter((c) => claimState(c.status) === 'accepted').sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
	const ordered = withdrawals.filter(withdrawalOk).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	for (const w of ordered) for (const c of accepted) if (!links.has(c.id) && sameInstant(c.updatedAt, w.createdAt)) links.set(c.id, w.id);
	for (const w of ordered) {
		let sum = r2(accepted.filter((c) => links.get(c.id) === w.id).reduce((s, c) => s + claimValue(c), 0));
		for (const c of accepted) {
			if (sum >= w.amount - 0.005) break;
			if (links.has(c.id) || Date.parse(c.updatedAt) > Date.parse(w.createdAt) || sum + claimValue(c) > w.amount + 0.005) continue;
			links.set(c.id, w.id);
			sum = r2(sum + claimValue(c));
		}
	}
	return links;
}

/** Days a withdrawal may take to reach the bank: its credit is looked for that long after it. */
export const CREDIT_WINDOW_DAYS = 40;

/** Withdrawal id → its bank credit (« VIR … WAWASHI »): same amount, within CREDIT_WINDOW_DAYS after it, each credit used once. */
export function bankCredits<C extends BankCredit>(withdrawals: readonly WawashiWithdrawal[], credits: readonly C[]): Map<string, C> {
	const out = new Map<string, C>();
	const used = new Set<number>();
	for (const w of [...withdrawals].filter(withdrawalOk).sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
		const start = dayOf(w.createdAt);
		const i = credits.findIndex((c, k) => !used.has(k) && Math.abs(c.amount - w.amount) < 0.01 && dayGap(start, c.date) >= 0 && dayGap(start, c.date) <= CREDIT_WINDOW_DAYS);
		if (i < 0) continue;
		used.add(i);
		out.set(w.id, credits[i]!);
	}
	return out;
}

/** Withdrawal id → day its bank credit landed. */
export function bankDays(withdrawals: readonly WawashiWithdrawal[], credits: readonly BankCredit[]): Map<string, string> {
	return new Map([...bankCredits(withdrawals, credits)].map(([id, c]) => [id, c.date]));
}

export type ClaimStep = 'paid' | 'sent' | 'accepted' | 'pending' | 'rejected' | 'unknown';

export interface ClaimView extends WawashiClaim {
	step: ClaimStep;
	withdrawal?: WawashiWithdrawal;
	/** Day the money reached the bank (statement), or Wawashi's completion day. */
	paidOn?: string;
	/** `paidOn` is the day of the credit on the bank statements. */
	onStatement?: boolean;
}

export interface Refund {
	/** Expected day on the bank account. */
	date: string;
	amount: number;
	claims: ClaimView[];
	/** A withdrawal already made and on its way, or the next one estimated. */
	source: 'transfer' | 'next';
	/** How the day was reckoned (tooltip). */
	how: string;
}

export interface WawashiView {
	claims: ClaimView[];
	/** Still to be paid back: validated, then waiting for the employer. */
	toRefund: { accepted: number; pending: number };
	refunds: Refund[];
	/** Claims waiting for the employer: the next refund once validated (date « si validé »). */
	pending: ClaimView[];
	/** Days from a withdrawal to the bank, from the last one completed (null without one). */
	lag: number | null;
	/** Bank credits (« day:amount ») already tied to a known withdrawal. */
	banked: string[];
}

/** Days the last completed withdrawal took to reach the bank (statement day, else Wawashi's completion day). */
function lastLag(withdrawals: readonly WawashiWithdrawal[], banked: Map<string, string>): number | null {
	const done = withdrawals.filter((w) => withdrawalOk(w) && (banked.has(w.id) || withdrawalDone(w))).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1);
	if (!done) return null;
	return Math.max(0, dayGap(dayOf(done.createdAt), banked.get(done.id) ?? dayOf(done.updatedAt)));
}

/** Day the next withdrawal should reach the bank: the last one's day of month, month after month, plus `lag`, never before `today`. */
export function nextRefundDay(lastCreated: string, lag: number, today: string): string {
	for (let k = 1; k <= 24; k++) {
		const day = addDays(addMonths(lastCreated, k), lag);
		if (day >= today) return day;
	}
	return addDays(today, lag);
}

/** Everything the Portage block and the Échéancier read from one Wawashi read and the bank credits. */
export function wawashiView(sync: WawashiSync | undefined, credits: readonly BankCredit[], today: string): WawashiView {
	const empty: WawashiView = { claims: [], toRefund: { accepted: 0, pending: 0 }, refunds: [], pending: [], lag: null, banked: [] };
	if (!sync) return empty;
	const links = linkClaims(sync.claims, sync.withdrawals);
	const banked = bankDays(sync.withdrawals, credits);
	const byId = new Map(sync.withdrawals.map((w) => [w.id, w]));
	const claims: ClaimView[] = sync.claims
		.map((c): ClaimView => {
			const w = byId.get(links.get(c.id) ?? '');
			const state = claimState(c.status);
			if (w) {
				const paidOn = banked.get(w.id) ?? (withdrawalDone(w) ? dayOf(w.updatedAt) : undefined);
				return { ...c, step: paidOn ? 'paid' : 'sent', withdrawal: w, ...(paidOn ? { paidOn } : {}), ...(banked.has(w.id) ? { onStatement: true } : {}) };
			}
			if (PAID.has(c.status)) return { ...c, step: 'paid', paidOn: dayOf(c.updatedAt) };
			return { ...c, step: state };
		})
		.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
	const lag = lastLag(sync.withdrawals, banked);
	const refunds: Refund[] = [];
	const inFlight = new Map<string, ClaimView[]>();
	for (const c of claims) if (c.step === 'sent') inFlight.set(c.withdrawal!.id, [...(inFlight.get(c.withdrawal!.id) ?? []), c]);
	for (const [id, list] of inFlight) {
		const w = byId.get(id)!;
		const date = addDays(dayOf(w.createdAt), lag ?? 0);
		refunds.push({ date: date < today ? today : date, amount: w.amount, claims: list, source: 'transfer', how: `virement Wawashi parti le ${formatDateShort(dayOf(w.createdAt))}${lag !== null ? `, + ${lag} j comme le dernier pour arriver sur le compte` : ''}` });
	}
	const accepted = claims.filter((c) => c.step === 'accepted');
	const last = [...sync.withdrawals].filter(withdrawalOk).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1);
	if (accepted.length && last && lag !== null) {
		const date = nextRefundDay(dayOf(last.createdAt), lag, today);
		refunds.push({ date, amount: r2(accepted.reduce((s, c) => s + claimValue(c), 0)), claims: accepted, source: 'next', how: `prochain virement un mois après celui du ${formatDateShort(dayOf(last.createdAt))}, + ${lag} j comme le dernier pour arriver sur le compte` });
	}
	refunds.sort((a, b) => a.date.localeCompare(b.date));
	const pending = claims.filter((c) => c.step === 'pending' || c.step === 'unknown');
	return {
		claims,
		toRefund: { accepted: r2(claims.filter((c) => c.step === 'accepted' || c.step === 'sent').reduce((s, c) => s + claimValue(c), 0)), pending: r2(pending.reduce((s, c) => s + claimValue(c), 0)) },
		refunds,
		pending,
		lag,
		banked: sync.withdrawals.filter((w) => banked.has(w.id)).map((w) => `${banked.get(w.id)}:${w.amount}`)
	};
}

/** True once a WAWASHI bank credit of the refund's amount landed after its claims were validated: the deadline is met. */
export function refundCredited(refund: Refund, credits: readonly BankCredit[], used: ReadonlySet<string> = new Set()): boolean {
	const since = refund.claims.map((c) => dayOf(c.withdrawal?.createdAt ?? c.updatedAt)).sort()[0] ?? refund.date;
	return credits.some((c) => !used.has(`${c.date}:${c.amount}`) && Math.abs(c.amount - refund.amount) < 0.01 && c.date >= since);
}

/** Expected Wawashi refunds as Échéancier incomes (from `from` to `to`), none once their bank credit is there. */
export function wawashiScheduleItems(view: WawashiView, credits: readonly BankCredit[], from: string, to: string): ScheduleItem[] {
	const banked = new Set(view.banked);
	return view.refunds
		.filter((r) => r.amount >= 0.01 && r.date <= to && !refundCredited(r, credits, banked))
		.map((r) => ({
			id: `wawashi:${r.date}`,
			date: r.date < from ? from : r.date,
			kind: 'income' as const,
			categoryId: 'revenus' as const,
			label: 'Remboursement Wawashi',
			amount: r.amount,
			href: '/avantages',
			confidence: 'moyenne' as const,
			doubt: 'Date à quelques jours près : le rythme du dernier virement Wawashi',
			estimate: `≈ vers le ${formatDateShort(r.date)} : ${r.claims.length} dépense${r.claims.length > 1 ? 's' : ''} validée${r.claims.length > 1 ? 's' : ''} (${r.how})`
		}));
}

/* ---------- Yearly use ---------- */

const ADVANTAGES: Record<string, string> = { HELP: 'Services à la personne', HOLIDAYS: 'Vacances' };
export const advantageLabel = (type: string): string => ADVANTAGES[type] ?? type.charAt(0) + type.slice(1).toLowerCase().replace(/_/g, ' ');

export interface AdvantageUse {
	type: string;
	label: string;
	used: number;
	pending: number;
	limit?: number;
}

/** Per advantage type, what the year's validated claims (spend day in `year`) use of its yearly limit. */
export function yearlyUse(claims: readonly ClaimView[], year: string): AdvantageUse[] {
	const out = new Map<string, AdvantageUse>();
	for (const c of claims) {
		if (!c.date.startsWith(year) || c.step === 'rejected') continue;
		const u = out.get(c.advantage) ?? { type: c.advantage, label: advantageLabel(c.advantage), used: 0, pending: 0 };
		if (c.step === 'pending' || c.step === 'unknown') u.pending = r2(u.pending + claimValue(c));
		else u.used = r2(u.used + claimValue(c));
		if (c.yearlyLimit !== undefined) u.limit = c.yearlyLimit;
		out.set(c.advantage, u);
	}
	return [...out.values()].sort((a, b) => b.used - a.used);
}

/* ---------- The activity statement's « chèques » line ---------- */

/** Wawashi's fee on the validated claims, charged on the turnover. */
export const WAWASHI_FEE_RATE = 0.05;
/** Yearly fees, once per calendar year: culture vouchers, Wawashi. */
export const YEARLY_FEES = { culture: 12, wawashi: 60 } as const;

export interface VoucherLine {
	mois: string;
	line: number;
	wawashi: number;
	fee: number;
	/** Culture vouchers and yearly fees that close the line to the cent, when found. */
	culture?: number;
	yearly?: number;
	/** What the parts leave unexplained (0 when the line is explained). */
	rest: number;
}

const previousMonth = (m: string) => addMonths(`${m}-01`, -1).slice(0, 7);

/**
 * The activity statement's « chèques » line month by month: the Wawashi claims a month validated
 * (paid back by the withdrawal of the next month) plus the 5 % fee, then the culture vouchers
 * credited that month or the next and the yearly fees, kept only when they close the line.
 */
export function explainVoucherLine(months: readonly { mois: string; cheques?: number }[], claims: readonly ClaimView[], cultureCredits: readonly { date: string; montant: number }[]): VoucherLine[] {
	const out: VoucherLine[] = [];
	for (const m of months) {
		if (!m.cheques) continue;
		const line = r2(Math.abs(m.cheques));
		const wawashi = r2(claims.filter((c) => c.withdrawal && previousMonth(dayOf(c.withdrawal.createdAt).slice(0, 7)) === m.mois).reduce((s, c) => s + claimValue(c), 0));
		const fee = r2(wawashi * WAWASHI_FEE_RATE);
		const base = r2(line - wawashi - fee);
		const next = addMonths(`${m.mois}-01`, 1).slice(0, 7);
		const cultures = [...new Set([0, r2(cultureCredits.filter((c) => c.date.startsWith(m.mois)).reduce((s, c) => s + c.montant, 0)), r2(cultureCredits.filter((c) => c.date.startsWith(next)).reduce((s, c) => s + c.montant, 0))])];
		const yearlies = [0, YEARLY_FEES.culture, YEARLY_FEES.wawashi, YEARLY_FEES.culture + YEARLY_FEES.wawashi];
		let hit: { culture: number; yearly: number } | null = null;
		for (const culture of cultures) for (const yearly of yearlies) if (!hit && Math.abs(base - culture - yearly) < 0.02) hit = { culture, yearly };
		out.push({ mois: m.mois, line, wawashi, fee, ...(hit && hit.culture ? { culture: hit.culture } : {}), ...(hit && hit.yearly ? { yearly: hit.yearly } : {}), rest: hit ? 0 : base });
	}
	return out;
}

/* ---------- Bank credits ---------- */

/** A bank operation label of a Wawashi refund. */
export const isWawashiCredit = (label: string): boolean => /WAWASHI/i.test(label);

/** A WAWASHI credit of the statements, as the budget sees it. */
export interface WawashiBankCredit extends BankCredit {
	key: string;
	label: string;
	categoryId: CategoryId;
}

/** A spend of the statements (amount > 0) that a claim may have been sent for. */
export interface WawashiSpend {
	key: string;
	date: string;
	amount: number;
	categoryId: CategoryId;
}

/** Category of a claim whose spend is not on the statements, by advantage. */
const ADVANTAGE_CATEGORY: Record<string, CategoryId> = { HELP: 'logement', HOLIDAYS: 'vacances' };
/** Days between the day of a claim and the bank day of its spend. */
export const SPEND_WINDOW_DAYS = 60;
export const WAWASHI_LINES_ACCOUNT = 'wawashi';

/**
 * Wawashi refunds in the budget (#267): each bank credit tied to a withdrawal leaves the budget and
 * comes back as one line per claim it pays, on the credit day, in the category of the spend the
 * claim was sent for (same amount within SPEND_WINDOW_DAYS, the nearest, each spend once), else by
 * advantage, else the credit's own category; what the claims do not explain stays in the credit's
 * category. A withdrawal whose claims add up to more than its credit is left as it is.
 */
export function wawashiBudget(sync: WawashiSync | undefined, credits: readonly WawashiBankCredit[], spends: readonly WawashiSpend[]): { lines: Transaction[]; excluded: Map<string, string> } {
	const lines: Transaction[] = [];
	const excluded = new Map<string, string>();
	if (!sync) return { lines, excluded };
	const links = linkClaims(sync.claims, sync.withdrawals);
	const usedSpends = new Set<string>();
	for (const [wid, credit] of bankCredits(sync.withdrawals, credits)) {
		const paid = sync.claims.filter((c) => links.get(c.id) === wid).sort((a, b) => a.date.localeCompare(b.date));
		const total = r2(paid.reduce((sum, c) => sum + claimValue(c), 0));
		if (!paid.length || total > credit.amount + 0.005) continue;
		for (const c of paid) {
			const spend = spends.filter((x) => !usedSpends.has(x.key) && Math.abs(x.amount - c.amount) < 0.01 && Math.abs(dayGap(c.date, x.date)) <= SPEND_WINDOW_DAYS).sort((a, b) => Math.abs(dayGap(c.date, a.date)) - Math.abs(dayGap(c.date, b.date)))[0];
			if (spend) usedSpends.add(spend.key);
			const categoryId = spend?.categoryId ?? ADVANTAGE_CATEGORY[c.advantage] ?? credit.categoryId;
			const why = spend ? `la dépense du ${formatDateShort(spend.date)}` : `l’avantage ${advantageLabel(c.advantage)}`;
			lines.push(refundLine(credit.date, claimValue(c), `Remboursement Wawashi · ${c.name}`, categoryId, `Part du virement Wawashi du ${formatDateShort(credit.date)} qui rembourse « ${c.name} » (${advantageLabel(c.advantage)}, envoyé le ${formatDateShort(c.date)}) : déduite de la catégorie de ${why}.`));
		}
		const rest = r2(credit.amount - total);
		if (rest > 0.005) lines.push(refundLine(credit.date, rest, `Reste · ${credit.label}`, credit.categoryId, 'Ce que le virement Wawashi apporte en plus des dépenses remboursées'));
		excluded.set(credit.key, `Remboursement Wawashi : réparti dans la catégorie de chaque dépense remboursée (${paid.length} ligne${paid.length > 1 ? 's' : ''} « Remboursement Wawashi »)`);
	}
	return { lines, excluded };
}

function refundLine(date: string, amount: number, label: string, categoryId: CategoryId, note: string): Transaction {
	return {
		transaction_amount: { amount: amount.toFixed(2), currency: 'EUR' },
		booking_date: date,
		value_date: date,
		remittance_information: [label],
		credit_debit_indicator: 'CRDT',
		source: 'portage',
		account: WAWASHI_LINES_ACCOUNT,
		virtual_category: categoryId,
		note
	};
}
