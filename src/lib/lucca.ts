import type { ExpenseLine, ExpenseReport } from './portage';

/**
 * Lucca expense claims (#271), pure and testable. The umbrella company's expense reports are
 * declared in Lucca (Cleemy); the PDF the portal publishes comes only once the month is closed.
 * The server reads the newest claims and their lines; here they become provisional expense reports
 * (numero `lucca:<id>`) for the months that have no PDF yet, so the Portage page, the card-purchase
 * matching and the expected refunds see them right away. The PDF replaces them when it comes.
 */

export interface LuccaClaim {
	id: number;
	/** « Octobre 2026 ». */
	name: string;
	amount: number;
	/** Day it was declared (AAAA-MM-JJ). */
	declaredOn: string;
	/** Day the money was sent, once paid. */
	paidOn?: string;
	/** Created, Approved, Paid… and how Lucca names it (« Créée », « Approuvée », « Payée »). */
	status: { code: string; name: string };
}

export interface LuccaItem {
	id: number;
	claimId: number;
	date: string;
	nature: string;
	comment?: string;
	/** Paid back, in €. */
	amount: number;
	/** Amount in its own currency when not in euros. */
	original?: { amount: number; currency: string };
	/** Lucca receipt ids (#282). */
	receipts?: string[];
}

/** A Lucca receipt id (a GUID). */
export const isReceiptId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

const receiptIds = (v: unknown): string[] => (Array.isArray(v) ? v.map((r) => (isRecord(r) ? r.id : undefined)).filter(isReceiptId) : []);

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const day = (v: unknown): string | undefined => {
	const s = str(v);
	return s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : undefined;
};
const r2 = (n: number) => Math.round(n * 100) / 100;

function itemsOf(body: unknown): unknown[] | null {
	if (!isRecord(body) || !isRecord(body.data) || !Array.isArray(body.data.items)) return null;
	return body.data.items;
}

/** `GET api/v3/expenseClaims` (fields id, name, amount, declaredOn, paymentReceivedOn, status); null when not the expected answer. */
export function parseClaims(body: unknown): LuccaClaim[] | null {
	const items = itemsOf(body);
	if (!items) return null;
	return items.flatMap((x): LuccaClaim[] => {
		if (!isRecord(x)) return [];
		const id = num(x.id);
		const name = str(x.name);
		const amount = num(x.amount);
		const declaredOn = day(x.declaredOn);
		const status = isRecord(x.status) ? { code: str(x.status.code) ?? '', name: str(x.status.name) ?? '' } : null;
		if (id === undefined || !name || amount === undefined || !declaredOn || !status) return [];
		const paidOn = day(x.paymentReceivedOn);
		return [{ id, name, amount: r2(amount), declaredOn, ...(paidOn ? { paidOn } : {}), status }];
	});
}

/** `GET api/v3/expenseClaimItems` (fields id, expenseClaimId, purchasedOn, comment, expenseNature, processedAmounts, originalTransaction); null when not the expected answer. */
export function parseItems(body: unknown): LuccaItem[] | null {
	const items = itemsOf(body);
	if (!items) return null;
	return items.flatMap((x): LuccaItem[] => {
		if (!isRecord(x)) return [];
		const id = num(x.id);
		const claimId = num(x.expenseClaimId);
		const date = day(x.purchasedOn);
		const nature = isRecord(x.expenseNature) ? str(x.expenseNature.name) : undefined;
		const amounts = isRecord(x.processedAmounts) ? x.processedAmounts : {};
		const amount = num(amounts.reimbursedAmount) ?? num(amounts.netAmount);
		if (id === undefined || claimId === undefined || !date || amount === undefined) return [];
		const orig = isRecord(x.originalTransaction) ? x.originalTransaction : {};
		const currency = str(orig.currencyId);
		const gross = num(orig.grossAmount);
		const comment = str(x.comment) ?? str(x.merchant);
		const receipts = receiptIds(x.expenseReceipts);
		return [{ id, claimId, date, nature: nature ?? 'Dépense', amount: r2(amount), ...(comment ? { comment } : {}), ...(currency && currency !== 'EUR' && gross !== undefined ? { original: { amount: gross, currency } } : {}), ...(receipts.length ? { receipts } : {}) }];
	});
}

const MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];

/** Month of a claim (AAAA-MM): from its name (« Octobre 2026 »), else the month most of its lines are in. */
export function claimMonth(claim: LuccaClaim, items: readonly LuccaItem[]): string | null {
	const words = claim.name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/);
	const m = MONTHS.findIndex((x) => words.includes(x));
	const y = words.find((w) => /^20\d\d$/.test(w));
	if (m >= 0 && y) return `${y}-${String(m + 1).padStart(2, '0')}`;
	const counts = new Map<string, number>();
	for (const i of items) counts.set(i.date.slice(0, 7), (counts.get(i.date.slice(0, 7)) ?? 0) + 1);
	return [...counts].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0]?.[0] ?? null;
}

export const LUCCA_PREFIX = 'lucca:';
export const isLuccaReport = (r: Pick<ExpenseReport, 'numero'>): boolean => r.numero.startsWith(LUCCA_PREFIX);

/** A claim as an expense report of the Portage page (lines in date order). */
export function luccaReport(claim: LuccaClaim, items: readonly LuccaItem[]): ExpenseReport | null {
	const mine = items.filter((i) => i.claimId === claim.id).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
	const mois = claimMonth(claim, mine);
	if (!mois) return null;
	const numero = `${LUCCA_PREFIX}${claim.id}`;
	const lignes: ExpenseLine[] = mine.map((i, k) => ({
		id: `${numero}-${k + 1}`,
		n: k + 1,
		date: i.date,
		nature: i.nature,
		type: '',
		montant: i.amount,
		...(i.original ? { devise: { montant: i.original.amount, code: i.original.currency } } : {}),
		...(i.comment ? { commentaire: i.comment } : {}),
		...(i.receipts ? { recus: i.receipts } : {})
	}));
	return { numero, mois, declareeLe: claim.declaredOn, etat: `Lucca · ${claim.status.name || claim.status.code}`, total: claim.amount, lignes };
}

/** Lines of a PDF report get the receipts of the Lucca line of the same day and amount (one line each). */
export function withReceipts(report: ExpenseReport, items: readonly LuccaItem[]): ExpenseReport {
	const free = items.filter((i) => i.receipts?.length);
	let changedAny = false;
	const lignes = report.lignes.map((l) => {
		const k = free.findIndex((i) => i.date === l.date && Math.abs(i.amount - l.montant) < 0.01);
		if (k < 0) return l;
		const [hit] = free.splice(k, 1);
		changedAny = true;
		return { ...l, recus: hit!.receipts! };
	});
	return changedAny ? { ...report, lignes } : report;
}

/**
 * Expense reports once Lucca is read: the PDF ones stay; the claims of a month stand for it only
 * while no PDF covers it (two claims of one month make one report); the claims read before are
 * replaced by the new read.
 */
export function mergeLuccaReports(notes: readonly ExpenseReport[], claims: readonly LuccaClaim[], items: readonly LuccaItem[]): ExpenseReport[] {
	const pdf = notes.filter((n) => !isLuccaReport(n)).map((n) => withReceipts(n, items));
	const covered = new Set(pdf.map((n) => n.mois));
	const byMonth = new Map<string, ExpenseReport>();
	for (const r of [...claims].sort((a, b) => a.declaredOn.localeCompare(b.declaredOn) || a.id - b.id).map((c) => luccaReport(c, items))) {
		if (!r || covered.has(r.mois)) continue;
		const prev = byMonth.get(r.mois);
		if (!prev) {
			byMonth.set(r.mois, r);
			continue;
		}
		const numero = `${prev.numero}+${r.numero.slice(LUCCA_PREFIX.length)}`;
		const lignes = [...prev.lignes, ...r.lignes].sort((a, b) => a.date.localeCompare(b.date)).map((l, k) => ({ ...l, id: `${numero}-${k + 1}`, n: k + 1 }));
		byMonth.set(r.mois, { ...prev, numero, total: r2(prev.total + r.total), etat: r.etat, declareeLe: r.declareeLe, lignes });
	}
	return [...pdf, ...byMonth.values()].sort((a, b) => a.mois.localeCompare(b.mois));
}

/** A Lucca expense nature (Logiciel, Télétravail…). */
export interface LuccaNature {
	id: number;
	name: string;
}

/** `GET api/expenseNatures` (fields id, name): null when not the expected answer; one per name (the lowest id). */
export function parseNatures(body: unknown): LuccaNature[] | null {
	const items = itemsOf(body) ?? (isRecord(body) && Array.isArray(body.data) ? body.data : null);
	if (!items) return null;
	const byName = new Map<string, LuccaNature>();
	for (const x of items) {
		if (!isRecord(x)) continue;
		const id = num(x.id);
		const name = str(x.name);
		if (id === undefined || !name) continue;
		const prev = byName.get(name);
		if (!prev || id < prev.id) byName.set(name, { id, name });
	}
	return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

/** What the app sends to make an expense draft in Lucca (#280): the user checks and files it there. */
export interface LuccaDraft {
	natureId: number;
	/** Purchase day (AAAA-MM-JJ). */
	date: string;
	/** Amount paid, in its own currency. */
	amount: number;
	/** ISO code (EUR, USD…). */
	currency: string;
	merchant?: string;
	comment?: string;
}

export function isValidDraft(d: unknown): d is LuccaDraft {
	if (!isRecord(d)) return false;
	const okText = (v: unknown) => v === undefined || (typeof v === 'string' && v.length <= 200);
	return (
		typeof d.natureId === 'number' && Number.isInteger(d.natureId) && d.natureId > 0 &&
		typeof d.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.date) &&
		typeof d.amount === 'number' && Number.isFinite(d.amount) && d.amount > 0 && d.amount < 100_000 &&
		typeof d.currency === 'string' && /^[A-Z]{3}$/.test(d.currency) &&
		okText(d.merchant) && okText(d.comment)
	);
}

/**
 * Body of `PUT api/v3/expenseTempItems/<id>`: the draft Lucca made from the receipt (read back),
 * with the nature, the day, the amounts, the merchant and the comment typed in the app. A foreign
 * amount keeps its currency and is converted at Lucca's rate (`rate`: 1 unit = rate €).
 */
export function draftBody(item: Record<string, unknown>, d: LuccaDraft, rate: number): Record<string, unknown> {
	const eur = r2(d.currency === 'EUR' ? d.amount : d.amount * rate);
	const keep = (k: string, fallback: unknown) => (item[k] !== undefined && item[k] !== null ? item[k] : fallback);
	return {
		id: item.id,
		ownerId: item.ownerId,
		expenseNatureId: d.natureId,
		purchasedOn: d.date,
		merchant: d.merchant ?? (typeof item.merchant === 'string' ? item.merchant : ''),
		...(d.comment ? { comment: d.comment } : {}),
		customFields: keep('customFields', {}),
		paymentMethodId: keep('paymentMethodId', 0),
		billable: keep('billable', false),
		quantity: keep('quantity', 1),
		axisSections: keep('axisSections', []),
		attendees: {},
		dailyAllowances: { steps: [], dailyItems: [] },
		originalTransaction: { currencyId: d.currency, grossAmount: r2(d.amount), isExpenseAbroad: false },
		processedAmounts: { grossAmount: eur, currencyId: 'EUR', exchangeRate: d.currency === 'EUR' ? 1 : rate, netAmount: eur, vatBases: [] },
		deviceId: 'Web',
		expenseReceipts: keep('expenseReceipts', [])
	};
}

/**
 * Nature to offer for a card purchase: the one of an earlier expense-report line matched to a
 * purchase of the same merchant, else the most used one (allowances left out), else none.
 */
export function suggestNature(merchant: string, past: readonly { merchant?: string; nature: string; allowance?: boolean }[], natures: readonly LuccaNature[]): LuccaNature | null {
	const byName = new Map(natures.map((n) => [n.name.toLowerCase(), n]));
	const key = merchant.trim().toLowerCase();
	const same = key ? past.filter((p) => p.merchant?.trim().toLowerCase() === key) : [];
	const pool = (same.length ? same : past).filter((p) => !p.allowance);
	const counts = new Map<string, number>();
	for (const p of pool) {
		const n = byName.get(p.nature.toLowerCase());
		if (n) counts.set(n.name, (counts.get(n.name) ?? 0) + 1);
	}
	const best = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
	return best ? byName.get(best[0].toLowerCase())! : null;
}

export interface RecurringExpense {
	nature: string;
	amount: number;
	comment?: string;
	month: string;
	/** Lucca receipt of the latest line, offered again (#283). */
	receipt?: string;
}

/**
 * Expenses made again month after month (remote-work allowance, phone…): the natures found in at
 * least two of the last three report months, with the amount and comment of their latest line,
 * newest first.
 */
export function recurringExpenses(reports: readonly ExpenseReport[], limit = 3): RecurringExpense[] {
	const months = [...new Set(reports.map((r) => r.mois).filter((m) => /^\d{4}-\d{2}$/.test(m)))].sort().slice(-3);
	const seen = new Map<string, { months: Set<string>; latest: ExpenseLine; month: string }>();
	for (const r of reports) {
		if (!months.includes(r.mois)) continue;
		for (const l of r.lignes) {
			const key = l.nature.trim().toLowerCase();
			if (!key || !(l.montant > 0)) continue;
			const s = seen.get(key);
			if (!s) seen.set(key, { months: new Set([r.mois]), latest: l, month: r.mois });
			else {
				s.months.add(r.mois);
				if (l.date > s.latest.date) Object.assign(s, { latest: l, month: r.mois });
			}
		}
	}
	return [...seen.values()]
		.filter((s) => s.months.size >= 2)
		.sort((a, b) => b.latest.date.localeCompare(a.latest.date) || a.latest.nature.localeCompare(b.latest.nature))
		.slice(0, limit)
		.map((s) => ({ nature: s.latest.nature, amount: s.latest.montant, ...(s.latest.commentaire ? { comment: s.latest.commentaire } : {}), month: s.month, ...(s.latest.recus?.[0] ? { receipt: s.latest.recus[0] } : {}) }));
}

/** The account's nature of that name (case left aside). */
export const natureNamed = (natures: readonly LuccaNature[], name: string): LuccaNature | null => natures.find((n) => n.name.toLowerCase() === name.trim().toLowerCase()) ?? null;

/** An expense draft waiting in Lucca (not yet in a claim). */
export interface LuccaDraftItem {
	id: number;
	date: string;
	nature?: string;
	amount?: number;
	currency?: string;
	comment?: string;
	receipts: string[];
}

/** `GET api/v3/expenseTempItems` → the drafts, newest first; null when not the expected answer. */
export function parseDrafts(body: unknown): LuccaDraftItem[] | null {
	const items = itemsOf(body);
	if (!items) return null;
	return items
		.flatMap((x): LuccaDraftItem[] => {
			if (!isRecord(x)) return [];
			const id = num(x.id);
			const date = day(x.purchasedOn) ?? day(x.createdAt);
			if (id === undefined || !date) return [];
			const nature = isRecord(x.expenseNature) ? str(x.expenseNature.name) : undefined;
			const orig = isRecord(x.originalTransaction) ? x.originalTransaction : {};
			const amount = num(orig.grossAmount);
			const currency = str(orig.currencyId);
			const comment = str(x.comment) ?? str(x.merchant);
			return [{ id, date, receipts: receiptIds(x.expenseReceipts), ...(nature ? { nature } : {}), ...(amount !== undefined && amount > 0 ? { amount: r2(amount) } : {}), ...(currency ? { currency } : {}), ...(comment ? { comment } : {}) }];
		})
		.sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
}
