import type { Adherent } from './biav';
import type { PlanPayment, SalaryPerCost } from './savingsPlan';
import type { CategoryId, Transaction } from './types';
import type { PdfLine } from './pdfNatixis';
import { creditDay, type SwileSync } from './swile';
import type { SwileOrder } from './swileOrders';
import type { WawashiSync } from './wawashi';
import { todayIso } from './rangeCalendar';

/**
 * Portage salarial (InfoPortage): pure module, testable with tsx.
 *
 * 1. Reads the 3 documents of the month: activity account (one table per month, columns found by
 *    their position), payslip, expense report.
 * 2. Matches expense-report lines with card purchases: the purchase date is in the label
 *    ('PAIEMENT CB 1809' = 18/09), and so is the foreign-currency amount ('36,00 USD').
 * 3. Computed entries for the BUDGET (never for bank balances):
 *    - meal vouchers: Swile credit (income) and meals (Alimentation);
 *    - culture vouchers: credit, then spending noted by hand;
 *    - purchases advanced for work: neutralised in their category;
 *    - part of the salary that reimburses those purchases: removed from income.
 *    Allowances (remote work, 'régul TT') stay income.
 */

/* ---------- Types ---------- */

export interface ActivityMonth {
	mois: string; // YYYY-MM
	jours?: number;
	ca?: number;
	fraisGestion?: number;
	chargesActivite?: number;
	cheques?: number;
	provision?: number;
	reserve?: number;
	totalCa?: number;
	salaireBase?: number;
	brut?: number;
	chargesSalariales?: number;
	rembFrais?: number;
	netAvantImpot?: number;
	impot?: number;
	netApresImpot?: number;
	chargesPatronales?: number;
	coutGlobal?: number;
	reserveDisponible?: number;
}

export interface ActivityStatement {
	periode: string; // YYYY-MM of the document
	tjm?: number;
	client?: string;
	clientFinal?: string;
	fraisGestionPct?: number;
	delaiPaiement?: string;
	/** 'Reste en attente de paiement client'. */
	attenteClient?: number;
	dateEntree?: string; // YYYY-MM-DD
	mois: ActivityMonth[];
}

export interface Payslip {
	mois: string; // YYYY-MM
	emploi?: string;
	brut?: number;
	titresRestaurant?: { nombre: number; partSalariale: number; partPatronale: number };
	rembFrais: number;
	netAvantImpot?: number;
	/** Withholding tax: base (net taxable), personal rate (%), amount. */
	pas?: { base?: number; taux: number; montant: number };
	netPaye: number;
	datePaiement?: string; // YYYY-MM-DD
}

export interface ExpenseLine {
	id: string; // `${numero}-${n}`
	n: number;
	date: string; // YYYY-MM-DD
	nature: string;
	type: string;
	montant: number; // incl. VAT, in €
	devise?: { montant: number; code: string };
	commentaire?: string;
	/** Lucca receipt ids of the line (#282). */
	recus?: string[];
}

export interface ExpenseReport {
	numero: string;
	mois: string; // YYYY-MM of the expenses
	declareeLe?: string;
	etat?: string;
	total: number;
	lignes: ExpenseLine[];
}

export interface ClaimGauge {
	declared: number;
	toDeclare: number;
	/** Part already declared, 0–1. */
	share: number;
}

/** A month's expense claims so far (#376): declared in its notes, and the purchases still to declare; null when both are empty. */
export function claimGauge(reports: readonly Pick<ExpenseReport, 'mois' | 'total'>[], purchases: readonly { date: string; amount: number }[], month: string): ClaimGauge | null {
	const declared = Math.round(reports.reduce((s, r) => (r.mois === month ? s + r.total : s), 0) * 100) / 100;
	const toDeclare = Math.round(purchases.reduce((s, p) => (p.date.slice(0, 7) === month ? s + p.amount : s), 0) * 100) / 100;
	if (declared <= 0 && toDeclare <= 0) return null;
	return { declared, toDeclare, share: declared / (declared + toDeclare) };
}

export interface VoucherCredit {
	id: string;
	date: string;
	montant: number;
	libelle: string;
}

export interface VoucherSpend extends VoucherCredit {
	categoryId: CategoryId;
	subId?: string;
}

export interface PortageData {
	/**
	 * Activity account: the header of the newest one imported, and every month any of them gave (a
	 * newer statement wins on the months it shares with an older one; the months of a past year stay).
	 */
	compte?: ActivityStatement;
	paies: Payslip[];
	notes: ExpenseReport[];
	/** Manual choices: expense line id → operation key, 'aucune' or 'indemnite'. */
	choix: Record<string, string>;
	cheques: { credits: VoucherCredit[]; depenses: VoucherSpend[] };
	/** Meals paid with the Swile card, typed one by one (quick entry): they lower the month's lump. */
	swile?: VoucherSpend[];
	/** Daily Swile cap (€), 25 by default. */
	swilePlafond?: number;
	/** Last read of the Swile account (#258): balances, and the day the imported operations start. */
	swileSync?: SwileSync;
	/** Orders of the Swile gift shop (#262), newest first, with their PDFs in the vault. */
	swileOrders?: SwileOrder[];
	/** Shop orders whose gift card was spent (#277): the wallet shows them apart, dimmed. */
	cartesUtilisees?: string[];
	/** Payments noted on the savings plans (#427), newest first. */
	epargne?: PlanPayment[];
	/** Fund picked on each savings plan (id in FUNDS), for its entry fee (#431). */
	epargneFonds?: { pei?: string; pereco?: string };
	/** Last day the employer confirmed for the payment window under way, AAAA-MM-JJ (#431). */
	epargneLimite?: string;
	/** Coordinates printed on the AXA payment form 42d (#480); never the social security number. */
	adherent?: Adherent;
	/** Last read of the Wawashi benefits account (#264): claims and refund transfers. */
	wawashi?: WawashiSync;
	/** Last Lucca read (#271): its claims stand in `notes` as `lucca:` reports while no PDF covers their month. */
	luccaAt?: string;
	/** Tax provision in the budget (absent = active, neutral rate of the last salary). */
	impot?: TaxSetting;
	/** Vault names of the documents fetched from the InfoPortage portal and already imported here (#244). */
	fetched?: string[];
}

export interface TaxSetting {
	/** false = no provision in the budget. */
	provision?: boolean;
	/** Target rate (%) chosen by hand; absent = neutral rate of the last salary. */
	taux?: number;
}

export const emptyPortage = (): PortageData => ({ paies: [], notes: [], choix: {}, cheques: { credits: [], depenses: [] }, swile: [] });

/** Default daily cap of the Swile meal card (€). */
export const SWILE_DAILY_CAP = 25;

/** Lump of a month's meal vouchers not typed meal by meal: payslip value minus the detailed meals, never below 0. */
export function swileLump(value: number, detailed: number): number {
	return Math.max(0, r2(value - detailed));
}

/* ---------- Reading: helpers ---------- */

const LONG_MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const SHORT_MONTHS: Record<string, number> = {
	jan: 1, janv: 1, fév: 2, fev: 2, févr: 2, fevr: 2, mar: 3, mars: 3, avr: 4, avril: 4, mai: 5, juin: 6,
	juil: 7, juill: 7, août: 8, aout: 8, sept: 9, oct: 10, nov: 11, déc: 12, dec: 12
};
const r2 = (n: number) => Math.round(n * 100) / 100;
const pad = (n: number) => String(n).padStart(2, '0');

/** '1 234,56 €', '-98,70 €', '12,00 $', '2 345.67' → number; null otherwise. */
export function parseEuroAmount(s: string): number | null {
	const t = s.replace(/[\s  €$£]/g, '');
	if (!/^-?\d+(?:[.,]\d{1,2})?$/.test(t)) return null;
	return Number(t.replace(',', '.'));
}

/** '03/08/2026' → '2026-08-03'. */
function dateFr(s: string): string | undefined {
	const m = /(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
	return m ? `${m[3]}-${m[2]}-${m[1]}` : undefined;
}

/** 'Septembre 2026' → '2026-09'. */
function monthFr(name: string, year: string): string | undefined {
	const i = LONG_MONTHS.indexOf(name.toLowerCase());
	return i >= 0 ? `${year}-${pad(i + 1)}` : undefined;
}

/** Previous / next month of a 'YYYY-MM'. */
export function shiftPortageMonth(month: string, delta: number): string {
	const [y, m] = month.split('-').map(Number) as [number, number];
	const d = new Date(Date.UTC(y, m - 1 + delta, 1));
	return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

/** Last day of a 'YYYY-MM' month. */
export function endOfMonth(month: string): string {
	const [y, m] = month.split('-').map(Number) as [number, number];
	return `${month}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
}

const monthName = (month: string) => `${LONG_MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

/* ---------- Document type ---------- */

export type PortageDocumentType = 'compte' | 'paie' | 'ndf';

export function portageDocumentType(pages: PdfLine[][]): PortageDocumentType | null {
	const text = pages.flat().map((l) => l.text).join('\n');
	if (/^NDF #\d+/m.test(text) || /^Note de frais #\d+ - /im.test(text)) return 'ndf';
	if (/BULLETIN DE SALAIRE/i.test(text)) return 'paie';
	if (/Compte d'activit[ée]/i.test(text) && /Facturation du mois/i.test(text)) return 'compte';
	return null;
}

/*
 * ---------- Activity account ----------
 * Columns: month header (Jan … Déc) and a Total column; worked days are the integer line right
 * under the header; some values sit one line below their label (line 40).
 */

const ACTIVITY_ROWS: Record<number, keyof ActivityMonth> = {
	10: 'ca', 11: 'fraisGestion', 12: 'chargesActivite', 13: 'cheques', 14: 'provision', 15: 'reserve', 18: 'totalCa',
	20: 'salaireBase', 24: 'brut', 25: 'chargesSalariales', 26: 'rembFrais', 28: 'netAvantImpot', 29: 'impot',
	30: 'netApresImpot', 31: 'chargesPatronales', 32: 'coutGlobal', 40: 'reserveDisponible'
};

/**
 * Value of a header field: right of the label (same block, < 450 pt), else on the next line
 * (value shifted by one step, e.g. 'TJM').
 */
function headerField(lines: PdfLine[], label: string): string | undefined {
	for (let i = 0; i < lines.length; i++) {
		const items = lines[i]!.items;
		const j = items.findIndex((it) => it.str.trim() === label);
		if (j < 0) continue;
		const xl = items[j]!.x;
		const isNear = (it: { x: number }) => it.x > xl && it.x < xl + 450;
		const right = items.slice(j + 1).find(isNear);
		if (right) return right.str.trim();
		return lines[i + 1]?.items.find(isNear)?.str.trim();
	}
	return undefined;
}

export function parseActivityStatement(pages: PdfLine[][]): ActivityStatement | { error: string } {
	const lines = pages[0] ?? [];
	const title = lines.find((l) => /Compte d'activit/i.test(l.text) && /\d{4}-\d{2}/.test(l.text));
	const period = title?.text.match(/(\d{4}-\d{2})/)?.[1];
	if (!period) return { error: 'compte d’activité illisible (période absente)' };

	const headerIdx = lines.findIndex((l) => l.items.filter((it) => SHORT_MONTHS[it.str.trim().toLowerCase()] !== undefined).length >= 6);
	if (headerIdx < 0) return { error: 'compte d’activité illisible (colonnes des mois)' };
	const year = [...lines.slice(0, headerIdx)].reverse().find((l) => /^\d{4}$/.test(l.text.trim()))?.text.trim() ?? period.slice(0, 4);
	const columns = lines[headerIdx]!.items
		.filter((it) => SHORT_MONTHS[it.str.trim().toLowerCase()] !== undefined)
		.map((it) => ({ x: it.x, mois: `${year}-${pad(SHORT_MONTHS[it.str.trim().toLowerCase()]!)}` }));
	const xTotal = lines.slice(Math.max(0, headerIdx - 2), headerIdx).flatMap((l) => l.items).find((it) => it.str.trim() === 'Total')?.x ?? Infinity;
	const columnAt = (x: number): string | null => {
		let best = { d: Math.abs(x - xTotal), mois: null as string | null };
		for (const c of columns) if (Math.abs(x - c.x) < best.d) best = { d: Math.abs(x - c.x), mois: c.mois };
		return best.mois;
	};

	const byMonth = new Map<string, ActivityMonth>();
	const monthRow = (month: string) => byMonth.get(month) ?? byMonth.set(month, { mois: month }).get(month)!;
	const fill = (field: keyof ActivityMonth, items: { x: number; str: string }[]) => {
		for (const it of items) {
			const v = parseEuroAmount(it.str);
			const month = columnAt(it.x);
			if (v === null || !month) continue;
			(monthRow(month) as unknown as Record<string, number>)[field] = v;
		}
	};
	const daysLine = lines[headerIdx + 1];
	if (daysLine && daysLine.items.every((it) => /^\d{1,2}$/.test(it.str.trim()))) {
		for (const it of daysLine.items) {
			const month = columnAt(it.x);
			if (month) monthRow(month).jours = Number(it.str);
		}
	}
	for (let i = headerIdx + 1; i < lines.length; i++) {
		const items = lines[i]!.items;
		const num = Number(items[0]?.str.trim());
		if (!/^\d{2}$/.test(items[0]?.str.trim() ?? '') || !(num in ACTIVITY_ROWS)) continue;
		let values = items.slice(2).filter((it) => parseEuroAmount(it.str) !== null);
		if (!values.length && lines[i + 1] && !/^\d{2}$/.test(lines[i + 1]!.items[0]?.str.trim() ?? '')) {
			values = lines[i + 1]!.items.filter((it) => parseEuroAmount(it.str) !== null);
		}
		fill(ACTIVITY_ROWS[num]!, values);
	}

	const dailyRate = parseEuroAmount(headerField(lines, 'TJM') ?? '');
	const pending = parseEuroAmount(headerField(lines, 'Reste en attente de paiement client') ?? '');
	const pct = parseEuroAmount(headerField(lines, 'Frais de gestion (%)') ?? '');
	return {
		periode: period,
		...(dailyRate !== null ? { tjm: dailyRate } : {}),
		...(headerField(lines, 'Nom client') ? { client: headerField(lines, 'Nom client') } : {}),
		...(headerField(lines, 'Nom client final') ? { clientFinal: headerField(lines, 'Nom client final') } : {}),
		...(pct !== null ? { fraisGestionPct: pct } : {}),
		...(headerField(lines, 'Délai de paiement client') ? { delaiPaiement: headerField(lines, 'Délai de paiement client') } : {}),
		...(pending !== null ? { attenteClient: pending } : {}),
		...(dateFr(headerField(lines, "Date d'entrée") ?? '') ? { dateEntree: dateFr(headerField(lines, "Date d'entrée") ?? '') } : {}),
		mois: [...byMonth.values()].filter((m) => Object.keys(m).length > 1).sort((a, b) => a.mois.localeCompare(b.mois))
	};
}

/* ---------- Payslip ---------- */

const AMOUNT_PATTERN = String.raw`(\d{1,3}(?:[  ]\d{3})*[.,]\d{2})`;
const num = (s: string | undefined) => (s === undefined ? undefined : (parseEuroAmount(s) ?? undefined));

export function parsePayslip(pages: PdfLine[][]): Payslip | { error: string } {
	const texts = pages.flat().map((l) => l.text.replace(/\s+/g, ' ').trim());
	const matchLine = (re: RegExp) => texts.map((t) => re.exec(t)).find(Boolean) ?? null;
	const per = matchLine(/Période\s*:\s*([A-Za-zéû]+)\s+(\d{4})/);
	const month = per ? monthFr(per[1]!, per[2]!) : undefined;
	const net = matchLine(new RegExp(`^Net payé\\s+${AMOUNT_PATTERN}`));
	if (!month || !net) return { error: 'fiche de paie illisible (période ou net payé absent)' };
	const tr = matchLine(new RegExp(String.raw`^Titres-restaurant\s+([\d.]+)\s+[\d.]+\s+${AMOUNT_PATTERN}(?:\s+[\d.]+\s+[\d.]+\s+${AMOUNT_PATTERN})?`));
	const pas = matchLine(new RegExp(String.raw`prélevé à la source - PAS\s+${AMOUNT_PATTERN}\s+-\s*([\d.]+)\s+${AMOUNT_PATTERN}`));
	const job = matchLine(/^Emploi\s*:\s*(.+)$/);
	const payment = matchLine(/Paiement le (\d{2}\/\d{2}\/\d{4})/);
	return {
		mois: month,
		...(job ? { emploi: job[1]!.trim() } : {}),
		...(num(matchLine(new RegExp(`^Salaire brut\\s+${AMOUNT_PATTERN}`))?.[1]) !== undefined ? { brut: num(matchLine(new RegExp(`^Salaire brut\\s+${AMOUNT_PATTERN}`))?.[1]) } : {}),
		...(tr ? { titresRestaurant: { nombre: Number(tr[1]), partSalariale: num(tr[2])!, partPatronale: num(tr[3]) ?? num(tr[2])! } } : {}),
		rembFrais: num(matchLine(new RegExp(`^Remboursement de frais\\s+${AMOUNT_PATTERN}`))?.[1]) ?? 0,
		...(num(matchLine(new RegExp(`^Net à payer avant impôt sur le revenu\\s+${AMOUNT_PATTERN}`))?.[1]) !== undefined
			? { netAvantImpot: num(matchLine(new RegExp(`^Net à payer avant impôt sur le revenu\\s+${AMOUNT_PATTERN}`))?.[1]) }
			: {}),
		...(pas ? { pas: { base: num(pas[1])!, taux: Number(pas[2]), montant: num(pas[3])! } } : {}),
		netPaye: num(net[1])!,
		...(payment ? { datePaiement: dateFr(payment[1]!) } : {})
	};
}

/*
 * ---------- Expense report ----------
 * Foreign-currency amount: '12,00 $' followed by 'USD' (columns missing from older reports).
 */

export function parseExpenseReport(pages: PdfLine[][]): ExpenseReport | { error: string } {
	const lines = pages.flat();
	const header =
		lines.map((l) => /^NDF #(\d+)\s*:\s*([A-Za-zéû]+)\s+(\d{4}),\s*déclarée le (\d{2}\/\d{2}\/\d{4})/.exec(l.text.trim())).find(Boolean) ??
		lines.map((l) => /^Note de frais #(\d+)\s*-\s*([A-Za-zéû]+)\s+(\d{4})\s*-\s*déclarée le (\d{2}\/\d{2}\/\d{4})/i.exec(l.text.trim())).find(Boolean);
	const month = header ? monthFr(header[2]!, header[3]!) : undefined;
	if (!header || !month) return { error: 'note de frais illisible (en-tête NDF absent)' };
	const reportNo = header[1]!;
	const portal = /^Note de frais/i.test(header[0]);
	const status = lines.map((l) => /Etat\s*:\s*(\S+)/.exec(l.text)).find(Boolean)?.[1];
	const comments = new Map<string, string>();
	for (const l of lines) {
		const m = /^\((\d+)\)\s+(.+)$/.exec(l.text.trim());
		if (m) comments.set(m[1]!, m[2]!.trim());
	}
	const details = portal ? portalExpenseDetails(lines) : new Map<string, { commentaire?: string; type?: string }>();
	const expenseLines: ExpenseLine[] = [];
	for (const [k, l] of lines.entries()) {
		const it = l.items.map((x) => x.str.trim());
		if (!/^\d+$/.test(it[0] ?? '') || !/^\d{2}\/\d{2}\/\d{4}$/.test(it[1] ?? '')) continue;
		const ref = /^\((\d+)\)$/.exec(it[it.length - 1] ?? '')?.[1];
		const amounts = it.filter((s) => /€$/.test(s) && parseEuroAmount(s) !== null);
		const inclVat = parseEuroAmount(amounts[amounts.length - 1] ?? '');
		if (inclVat === null) continue;
		const currencyIdx = it.findIndex((s, k) => /^[A-Z]{3}$/.test(s) && k > 3);
		const currency = currencyIdx > 0 && it[currencyIdx] !== 'EUR' ? { montant: parseEuroAmount(it[currencyIdx - 1] ?? '') ?? 0, code: it[currencyIdx]! } : undefined;
		const cap = portal ? lines[k + 1]?.items.map((x) => x.str.trim()) : undefined;
		const detail = details.get(it[0]!);
		const comment = portal ? detail?.commentaire : ref ? comments.get(ref) : undefined;
		expenseLines.push({
			id: `${reportNo}-${it[0]}`,
			n: Number(it[0]),
			date: dateFr(it[1]!)!,
			nature: portal && cap?.length === 1 && /^\d+\s?€$/.test(cap[0]!) ? `${it[2] ?? ''} ${cap[0]}` : (it[2] ?? ''),
			type: portal ? (detail?.type ?? '') : (it[3] ?? ''),
			montant: inclVat,
			...(currency ? { devise: currency } : {}),
			...(comment ? { commentaire: comment } : {})
		});
	}
	const totalLine = lines.find((l) => /^total\b/i.test(l.text.trim()));
	const total = parseEuroAmount(totalLine?.items[totalLine.items.length - 1]?.str ?? '') ?? r2(expenseLines.reduce((s, l) => s + l.montant, 0));
	return { numero: reportNo, mois: month, ...(dateFr(header[4]!) ? { declareeLe: dateFr(header[4]!) } : {}), ...(status ? { etat: status } : {}), total, lignes: expenseLines };
}

/**
 * Expense report as the portal prints it (« Note de frais #N - Mois AAAA - déclarée le … »): one
 * page per expense (« Dépense #n ») giving its comment (the line under « Commentaires ») and its
 * type (« Type de frais : … », on two lines).
 */
function portalExpenseDetails(lines: readonly PdfLine[]): Map<string, { commentaire?: string; type?: string }> {
	const out = new Map<string, { commentaire?: string; type?: string }>();
	let current: string | null = null;
	for (const [k, l] of lines.entries()) {
		const text = l.text.trim();
		const head = /^Dépense #(\d+)\b/.exec(text);
		if (head) {
			current = head[1]!;
			out.set(current, {});
			continue;
		}
		if (!current) continue;
		const entry = out.get(current)!;
		if (text === 'Commentaires') {
			const next = lines[k + 1]?.text.trim() ?? '';
			if (next && !/^Fournisseur\b/.test(next)) entry.commentaire = next;
		}
		const type = /^Type de frais\s*:\s*(.*)$/.exec(text);
		if (type) entry.type = `${type[1]} ${lines[k + 1]?.text.trim() ?? ''}`.replace(/\s*-\s*$/, '').replace(/\s+/g, ' ').trim();
	}
	return out;
}

/* ---------- Matching with card purchases ---------- */

/** Allowance (remote work, 'TT' regularisation): no purchase behind it, it stays income. */
export function isAllowance(l: ExpenseLine): boolean {
	return /t[ée]l[ée]travail/i.test(l.nature) || /t[ée]l[ée]travail|\bTT\b/i.test(l.commentaire ?? '');
}

const labelOf = (tx: Transaction) => tx.remittance_information.join(' ');

/**
 * Card purchase date read from the label ('PAIEMENT CB 1809' → 18/09), else the booking date
 * (a December purchase booked in January belongs to the previous year; digits that are no day and
 * month, such as card digits, fall back to the booking date).
 */
export function purchaseDateFromLabel(tx: Transaction): string {
	const m = /\bCB\s+(\d{2})(\d{2})\b/.exec(labelOf(tx));
	if (!m || !tx.booking_date) return tx.booking_date;
	const day = Number(m[1]);
	const month = Number(m[2]);
	if (day < 1 || day > 31 || month < 1 || month > 12) return tx.booking_date;
	let year = Number(tx.booking_date.slice(0, 4));
	if (Number(m[2]) > Number(tx.booking_date.slice(5, 7))) year--;
	return `${year}-${m[2]}-${m[1]}`;
}

/** Original foreign-currency amount read from the label ('36,00 USD'). */
export function currencyFromLabel(tx: Transaction): { montant: number; code: string } | null {
	const m = /(\d+[.,]\d{2})\s?(USD|GBP|CHF|CAD|JPY|SGD)\b/.exec(labelOf(tx));
	return m ? { montant: Number(m[1]!.replace(',', '.')), code: m[2]! } : null;
}

const absDays = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
const debit = (tx: Transaction) => (tx.credit_debit_indicator === 'DBIT' ? Number(tx.transaction_amount.amount) : 0);

export type LineStatus = 'rapprochee' | 'probable' | 'indemnite' | 'aucune' | 'introuvable';

export interface MatchedLine {
	ligne: ExpenseLine;
	etat: LineStatus;
	/** Card operation kept (matched, probable, or chosen by hand). */
	tx?: Transaction;
	/** Other plausible purchases (manual choice). */
	candidats: Transaction[];
}

/**
 * Expense-report lines ↔ card purchases. Manual choices first; then automatic: same purchase
 * date (±1 d) and identical amount in € or in the foreign currency → matched; date ±3 d and
 * amount within 6 % → probable (to confirm). A purchase is used only once.
 */
export function matchExpenseReport(report: ExpenseReport, txs: Transaction[], choices: Record<string, string>, txKey: (tx: Transaction) => string, taken = new Set<string>()): MatchedLine[] {
	const byKey = new Map(txs.map((t) => [txKey(t), t]));
	const out = new Map<string, MatchedLine>();
	for (const l of report.lignes) {
		const c = choices[l.id];
		if (c === 'indemnite' || (c === undefined && isAllowance(l))) out.set(l.id, { ligne: l, etat: 'indemnite', candidats: [] });
		else if (c === 'aucune') out.set(l.id, { ligne: l, etat: 'aucune', candidats: [] });
		else if (c && byKey.has(c)) {
			taken.add(c);
			out.set(l.id, { ligne: l, etat: 'rapprochee', tx: byKey.get(c)!, candidats: [] });
		}
	}
	const purchases = txs.filter((t) => t.source !== 'portage' && t.booking_date && debit(t) > 0);
	for (const pass of ['rapprochee', 'probable'] as const) {
		for (const l of report.lignes) {
			if (out.has(l.id)) continue;
			const ok = purchases.filter((t) => {
				if (taken.has(txKey(t))) return false;
				const dayGap = absDays(purchaseDateFromLabel(t), l.date);
				const foreign = currencyFromLabel(t);
				if (pass === 'rapprochee')
					return dayGap <= 1 && (Math.abs(debit(t) - l.montant) < 0.01 || (!!l.devise && !!foreign && foreign.code === l.devise.code && Math.abs(foreign.montant - l.devise.montant) < 0.01));
				return dayGap <= 3 && Math.abs(debit(t) - l.montant) <= l.montant * 0.06;
			});
			ok.sort((a, b) => absDays(purchaseDateFromLabel(a), l.date) - absDays(purchaseDateFromLabel(b), l.date) || Math.abs(debit(a) - l.montant) - Math.abs(debit(b) - l.montant));
			if (ok[0]) {
				taken.add(txKey(ok[0]));
				out.set(l.id, { ligne: l, etat: pass, tx: ok[0], candidats: [] });
			}
		}
	}
	return report.lignes.map((l) => {
		const r = out.get(l.id) ?? { ligne: l, etat: 'introuvable' as const, candidats: [] };
		if (r.etat === 'introuvable' || r.etat === 'probable') {
			r.candidats = purchases
				.filter((t) => !taken.has(txKey(t)) && absDays(purchaseDateFromLabel(t), l.date) <= 15)
				.sort((a, b) => Math.abs(debit(a) - l.montant) - Math.abs(debit(b) - l.montant))
				.slice(0, 8);
		}
		return r;
	});
}

/** Why a line is only « à confirmer »: what differs between the expense and the card purchase kept. */
export interface MatchDoubt {
	/** Card debit − expense amount, in €. */
	gap: number;
	/** Gap over the expense amount, in %. */
	pct: number;
	/** Purchase day − expense day (label date), in days. */
	days: number;
	/** The expense is in a foreign currency the bank label does not show: the gap is the exchange. */
	exchange: boolean;
	/** Other purchases that fit as well (date ±3 d, amount within 6 %). */
	others: number;
}

export function matchDoubt(r: MatchedLine): MatchDoubt | null {
	if (r.etat !== 'probable' || !r.tx) return null;
	const l = r.ligne;
	const gap = Math.round((debit(r.tx) - l.montant) * 100) / 100;
	const days = Math.round((Date.parse(`${purchaseDateFromLabel(r.tx)}T00:00:00Z`) - Date.parse(`${l.date}T00:00:00Z`)) / 86_400_000);
	const others = r.candidats.filter((t) => absDays(purchaseDateFromLabel(t), l.date) <= 3 && Math.abs(debit(t) - l.montant) <= l.montant * 0.06).length;
	return { gap, pct: l.montant ? Math.round((gap / l.montant) * 1000) / 10 : 0, days, exchange: !!l.devise && !currencyFromLabel(r.tx), others };
}

/** All reports, a purchase being used only once; a purchase chosen by hand anywhere is never matched automatically elsewhere. */
export function matchAllReports(data: PortageData, txs: Transaction[], txKey: (tx: Transaction) => string): Map<string, MatchedLine[]> {
	const taken = new Set<string>(Object.values(data.choix).filter((c) => c !== 'indemnite' && c !== 'aucune'));
	const out = new Map<string, MatchedLine[]>();
	for (const report of [...data.notes].sort((a, b) => a.mois.localeCompare(b.mois))) out.set(report.numero, matchExpenseReport(report, txs, data.choix, txKey, taken));
	return out;
}

/** A line counts as 'advanced and matched' (neutralised in the budget). */
export const isMatchedAdvance = (r: MatchedLine) => r.etat === 'rapprochee' && !!r.tx;

/* ---------- Salary received ---------- */

/** Label of a transfer from the umbrella company. */
export const SALARY_LABEL = /INFOPORTAGE|INFO PORTAGE/i;

const transferMemo = new WeakMap<readonly Transaction[], WeakMap<readonly Payslip[], Map<string, Transaction>>>();

/**
 * Salary transfer of each payslip: an umbrella-company credit of the net paid amount within 40
 * days of the payment date, each credit given to one payslip only, the closest pairs first.
 */
export function salaryTransfers(paies: readonly Payslip[], txs: readonly Transaction[]): Map<string, Transaction> {
	const cached = transferMemo.get(txs)?.get(paies);
	if (cached) return cached;
	const credits = txs.filter((t) => t.source !== 'portage' && t.credit_debit_indicator === 'CRDT' && t.booking_date && SALARY_LABEL.test(labelOf(t)));
	const pairs: { mois: string; tx: Transaction; gap: number }[] = [];
	for (const p of paies) {
		const ref = p.datePaiement ?? endOfMonth(p.mois);
		for (const t of credits) {
			const gap = absDays(t.booking_date, ref);
			if (Math.abs(Number(t.transaction_amount.amount) - p.netPaye) < 0.01 && gap <= 40) pairs.push({ mois: p.mois, tx: t, gap });
		}
	}
	pairs.sort((a, b) => a.gap - b.gap);
	const out = new Map<string, Transaction>();
	const used = new Set<Transaction>();
	for (const { mois, tx } of pairs) {
		if (out.has(mois) || used.has(tx)) continue;
		out.set(mois, tx);
		used.add(tx);
	}
	if (!transferMemo.has(txs)) transferMemo.set(txs, new WeakMap());
	transferMemo.get(txs)!.set(paies, out);
	return out;
}

/** Salary transfer of one payslip, given the other payslips that may claim the same credit. */
export function salaryTransfer(payslip: Payslip, txs: readonly Transaction[], paies: readonly Payslip[] = [payslip]): Transaction | undefined {
	return salaryTransfers(paies.includes(payslip) ? paies : [...paies, payslip], txs).get(payslip.mois);
}

/* ---------- Budget entries ---------- */

export const PORTAGE_ACCOUNT = 'portage';

/**
 * Budget entry of a spend paid with the Swile card or culture vouchers (its key holds an expected
 * refund); `rank` tells identical spends of a day apart (see voucherSpendRank).
 */
export function voucherSpendEntry(s: VoucherSpend, voucher: 'swile' | 'culture', rank = 0): Transaction {
	const tx =
		voucher === 'swile'
			? entry(s.date, -s.montant, `Payé en Swile : ${s.libelle}`, s.categoryId, 'Repas payé avec la carte Swile (saisie rapide)', s.subId)
			: entry(s.date, -s.montant, `Payé en chèques culture : ${s.libelle}`, s.categoryId, 'Dépense en chèques culture (onglet Portage)', s.subId);
	return rank ? { ...tx, dup_index: rank } : tx;
}

/** Number of identical spends (same day, amount and label) typed before this one. */
export function voucherSpendRank(list: readonly VoucherSpend[], s: VoucherSpend): number {
	let rank = 0;
	for (const x of list) {
		if (x === s || x.id === s.id) return rank;
		if (x.date === s.date && x.montant === s.montant && x.libelle === s.libelle) rank++;
	}
	return rank;
}

function entry(date: string, signedAmount: number, label: string, category: CategoryId, note: string, subId?: string): Transaction {
	return {
		transaction_amount: { amount: Math.abs(signedAmount).toFixed(2), currency: 'EUR' },
		booking_date: date,
		value_date: date,
		remittance_information: [label],
		credit_debit_indicator: signedAmount >= 0 ? 'CRDT' : 'DBIT',
		source: 'portage',
		account: PORTAGE_ACCOUNT,
		virtual_category: category,
		...(subId ? { virtual_subcategory: subId } : {}),
		note
	};
}

/**
 * Computed entries (source 'portage'), to add to the BUDGET operations only. `categoryOf`:
 * current category of a bank operation (that of a neutralised purchase). Tax not withheld (rate
 * too low) is set aside on the day the salary arrives; a purchase advanced for work is
 * neutralised in its own category in the month of the purchase; the reimbursement included in
 * the next month's salary is not income.
 */
export function portageEntries(data: PortageData, txs: Transaction[], txKey: (tx: Transaction) => string, categoryOf: (tx: Transaction) => CategoryId, years?: PortageYears | null): Transaction[] {
	const out: Transaction[] = [];
	for (const p of data.paies) {
		const tr = p.titresRestaurant;
		if (tr && tr.nombre > 0) {
			const value = r2(tr.partSalariale + tr.partPatronale);
			const date = endOfMonth(p.mois);
			const credited = creditDay(data.swileSync?.credits, date, value);
			out.push(entry(credited ?? date, value, `Titres-restaurant Swile · ${monthName(p.mois)}`, 'revenus', `${tr.nombre} tickets de ${r2(value / tr.nombre)} € (moitié retenue sur ton salaire, moitié payée sur ton chiffre d'affaires sans charges ni impôt)${credited ? ', crédités sur ta carte Swile ce jour-là' : ''}`));
			const detailed = r2((data.swile ?? []).filter((s) => s.date.startsWith(p.mois)).reduce((s, x) => s + x.montant, 0));
			const lump = data.swileSync && endOfMonth(p.mois) >= data.swileSync.from ? 0 : swileLump(value, detailed);
			if (lump > 0) out.push(entry(date, -lump, `Repas en titres-restaurant (Swile) · ${monthName(p.mois)}`, 'alimentation', detailed > 0 ? `Le reste du mois : ${eur(detailed)} de repas sont saisis un par un` : 'Compté comme dépensé dans le mois : l’historique Swile n’est pas importable'));
		}
	}
	for (const s of data.swile ?? []) out.push(voucherSpendEntry(s, 'swile', voucherSpendRank(data.swile ?? [], s)));
	for (const pr of portageTaxProvisions(data, years)) {
		const payslip = data.paies.find((p) => p.mois === pr.mois)!;
		const date = salaryTransfer(payslip, txs, data.paies)?.booking_date ?? payslip.datePaiement ?? endOfMonth(pr.mois);
		const adjustmentMonth = `septembre ${Number(pr.mois.slice(0, 4)) + 1}`;
		if (pr.montant < 0) out.push(entry(date, -pr.montant, `Reprise de provision impôt · ${monthName(pr.mois)}`, 'impots', `Prélevé à ${pct(pr.tauxPreleve)}, plus que les ≈ ${pct(pr.tauxVise)} de l'année : ce surplus paie l'impôt mis de côté les mois d'avant, ${eur(-pr.montant)} rendus au budget.`));
		else out.push(entry(date, -pr.montant, `Provision impôt · ${monthName(pr.mois)}`, 'impots', `Prélevé à ${pct(pr.tauxPreleve)} au lieu de ≈ ${pct(pr.tauxVise)} sur ${eur(pr.base)} imposables : mis de côté pour la régularisation de ${adjustmentMonth}. Quand elle sera prélevée, exclus-la du budget pour ne pas la compter deux fois.`));
	}
	for (const c of data.cheques.credits) out.push(entry(c.date, c.montant, `Chèques culture · ${c.libelle}`, 'revenus', 'Porte-monnaie chèques culture (onglet Portage)'));
	for (const d of data.cheques.depenses) out.push(voucherSpendEntry(d, 'culture', voucherSpendRank(data.cheques.depenses, d)));

	const matches = matchAllReports(data, txs, txKey);
	for (const report of data.notes) {
		const matched = (matches.get(report.numero) ?? []).filter(isMatchedAdvance);
		for (const r of matched) {
			out.push(entry(r.tx!.booking_date, r.ligne.montant, `Note de frais ${monthName(report.mois)} : ${r.ligne.nature}${r.ligne.commentaire ? ` (${r.ligne.commentaire})` : ''}`, categoryOf(r.tx!), 'Achat avancé pour le portage, remboursé avec le salaire du mois suivant'));
		}
		const payslip = data.paies.find((p) => p.mois === shiftPortageMonth(report.mois, 1));
		const transfer = payslip ? salaryTransfer(payslip, txs, data.paies) : undefined;
		const advanced = r2(matched.reduce((s, r) => s + r.ligne.montant, 0));
		if (transfer && advanced > 0) {
			out.push(entry(transfer.booking_date, -advanced, `Frais avancés remboursés dans le salaire (note de frais ${monthName(report.mois)})`, 'revenus', 'Part du virement qui rembourse tes achats pro : retirée des revenus'));
		}
	}
	return out;
}

/* ---------- Reserve and net salary ---------- */

/** Lines always deducted from the revenue, whatever the month: their sign tells the statement's convention. */
const ALWAYS_DEDUCTED = ['fraisGestion', 'chargesPatronales', 'chargesSalariales', 'chargesActivite', 'cheques'] as const;

/**
 * The statement prints its deductions with a minus sign (the parser keeps it): -1 then, +1 for a
 * statement written the other way round. Told by the first always-deducted line it gives (the
 * management fee first), never by the reserve, which goes either way; -1 when none is given.
 */
export function deductionSign(m: ActivityMonth): -1 | 1 {
	const told = ALWAYS_DEDUCTED.map((k) => m[k]).find((v) => v !== undefined && v !== 0);
	return (told ?? -1) > 0 ? 1 : -1;
}

/**
 * What a month set aside for you on the activity account (> 0), or gave back (< 0): the reserve
 * and the provision. Line 40 of the statement holds their sum; without it, lines 14 and 15.
 */
export function monthSetAside(m: ActivityMonth): { reserve: number; provision: number; total: number } {
	const sign = deductionSign(m);
	const reserve = r2(sign * (m.reserve ?? 0));
	const provision = r2(sign * (m.provision ?? 0));
	return { reserve, provision, total: m.reserveDisponible !== undefined ? r2(m.reserveDisponible) : r2(reserve + provision) };
}

/** Reserve available on the activity account: every month any statement gave, since the start. */
export function reserveTotal(statement: ActivityStatement | undefined): { total: number; reserve: number; provision: number; asOf: string | null } {
	const months = statement?.mois ?? [];
	const parts = months.map(monthSetAside);
	const sum = (k: 'total' | 'reserve' | 'provision') => r2(parts.reduce((s, p) => s + p[k], 0));
	const last = months.filter((m) => m.reserveDisponible !== undefined || m.reserve !== undefined).at(-1)?.mois;
	return { total: sum('total'), reserve: sum('reserve'), provision: sum('provision'), asOf: last ? endOfMonth(last) : null };
}

/** Net salary of a month without the expenses it pays back (the transfer is bigger in a month with a refund). */
export function netSalary(a: ActivityMonth | undefined, p: Payslip | undefined): number | undefined {
	const paid = p?.netPaye ?? a?.netApresImpot;
	if (paid === undefined) return undefined;
	return r2(paid - Math.abs(p ? p.rembFrais : (a?.rembFrais ?? 0)));
}

/** What 1 € of culture voucher really costs in salary (#265). */
export interface VoucherCostRatio {
	/** Month of the payslip it comes from. */
	month: string;
	/** Net before income tax per € of employer cost: (gross − employee charges) / (gross + employer charges). */
	beforeTax: number;
	/** The same once the month's withholding rate is taken. */
	afterTax: number;
	/** Withholding rate of that month (%), 0 when unknown. */
	taxRate: number;
}

/**
 * Culture vouchers are paid from the turnover without social charges: 1 € of voucher would have
 * been `beforeTax` € of net salary. Taken from the newest month with a payslip and the activity
 * account's charges; both charge lines include the meal-voucher parts, taken out here. Null when
 * no month has them.
 */
export function voucherCostRatio(data: PortageData): VoucherCostRatio | null {
	const payslips = new Map(data.paies.map((p) => [p.mois, p]));
	const months = [...(data.compte?.mois ?? [])].sort((a, b) => b.mois.localeCompare(a.mois));
	for (const m of months) {
		const p = payslips.get(m.mois);
		const gross = Math.abs(p?.brut ?? m.brut ?? 0);
		if (!p || !(gross > 0) || m.chargesSalariales === undefined || m.chargesPatronales === undefined) continue;
		const employee = Math.abs(m.chargesSalariales) - (p.titresRestaurant?.partSalariale ?? 0);
		const employer = Math.abs(m.chargesPatronales) - (p.titresRestaurant?.partPatronale ?? 0);
		if (employee < 0 || employer < 0 || employee >= gross) continue;
		const beforeTax = (gross - employee) / (gross + employer);
		const taxRate = p.pas && p.pas.taux >= 0 ? p.pas.taux : 0;
		return { month: m.mois, beforeTax: Math.round(beforeTax * 10000) / 10000, afterTax: Math.round(beforeTax * (1 - taxRate / 100) * 10000) / 10000, taxRate };
	}
	return null;
}

export interface ReserveAsSalary {
	/** Reserve available on the activity account (€ of employer cost). */
	cost: number;
	/** About how much net taxable income it makes once paid as salary. */
	taxable: number;
	/** Day the reserve is known for, and month of the payslip the conversion comes from. */
	asOf: string | null;
	month: string;
}

/**
 * The reserve of the activity account paid out as salary: the net taxable income it would make,
 * at the charges of the newest month with a payslip (net taxable per € of gross plus employer
 * charges). Null without a reserve or without such a month.
 */
export function reserveAsSalary(data: PortageData): ReserveAsSalary | null {
	const reserve = reserveTotal(data.compte);
	if (!(reserve.total > 0)) return null;
	const payslips = new Map(data.paies.map((p) => [p.mois, p]));
	const months = [...(data.compte?.mois ?? [])].sort((a, b) => b.mois.localeCompare(a.mois));
	for (const m of months) {
		const p = payslips.get(m.mois);
		const gross = Math.abs(p?.brut ?? m.brut ?? 0);
		const taxable = p ? taxableBase(p) : 0;
		if (!p || !(gross > 0) || !(taxable > 0) || m.chargesPatronales === undefined) continue;
		const ratio = taxable / (gross + Math.abs(m.chargesPatronales));
		if (!(ratio > 0 && ratio < 1)) continue;
		return { cost: r2(reserve.total), taxable: Math.round(reserve.total * ratio), asOf: reserve.asOf, month: m.mois };
	}
	return null;
}

/**
 * What 1 € of salary cost (gross plus employer charges) gives, from the newest month with a
 * payslip and its employer charges: net before income tax and net taxable, with the withholding
 * rate of that payslip. Null without one.
 */
export function salaryPerCost(data: PortageData): SalaryPerCost | null {
	const payslips = new Map(data.paies.map((p) => [p.mois, p]));
	const months = [...(data.compte?.mois ?? [])].sort((a, b) => b.mois.localeCompare(a.mois));
	for (const m of months) {
		const p = payslips.get(m.mois);
		const gross = Math.abs(p?.brut ?? m.brut ?? 0);
		const taxable = p ? taxableBase(p) : 0;
		if (!p || !(gross > 0) || !(taxable > 0) || m.chargesSalariales === undefined || m.chargesPatronales === undefined) continue;
		const cost = gross + Math.abs(m.chargesPatronales);
		const net = gross - Math.abs(m.chargesSalariales);
		if (!(net > 0 && net < cost && taxable < cost)) continue;
		return { month: m.mois, netBeforeTax: Math.round((net / cost) * 10000) / 10000, taxable: Math.round((taxable / cost) * 10000) / 10000, pasRate: p.pas?.taux ?? 0, cost: Math.round(cost * 100) / 100 };
	}
	return null;
}

/*
 * ---------- Money waiting for you ----------
 * A report already included in a payslip is part of the expected salary: never counted twice.
 */

export interface PendingMoney {
	client?: number;
	delaiClient?: string;
	reserve?: number;
	/** Expense reports whose reimbursing salary is not known yet (payslip missing). */
	frais: { numero: string; mois: string; montant: number; salaire: string }[];
	/** Salaries paid (payslip) that have not reached the account yet. */
	salaires: { mois: string; montant: number; datePaiement?: string }[];
}

export function pendingMoney(data: PortageData, txs: Transaction[]): PendingMoney {
	const reserve = reserveTotal(data.compte).total;
	return {
		...(data.compte?.attenteClient !== undefined ? { client: data.compte.attenteClient } : {}),
		...(data.compte?.delaiPaiement ? { delaiClient: data.compte.delaiPaiement } : {}),
		...(reserve ? { reserve: r2(reserve) } : {}),
		frais: data.notes
			.filter((n) => !data.paies.some((p) => p.mois === shiftPortageMonth(n.mois, 1)))
			.map((n) => ({ numero: n.numero, mois: n.mois, montant: n.total, salaire: shiftPortageMonth(n.mois, 1) })),
		salaires: data.paies.filter((p) => !salaryTransfer(p, txs, data.paies)).map((p) => ({ mois: p.mois, montant: p.netPaye, ...(p.datePaiement ? { datePaiement: p.datePaiement } : {}) }))
	};
}

/* ---------- Tax: withholding-tax alerts ---------- */

/**
 * Official neutral rate grid ('taux par défaut'), mainland France, 2025: monthly base (net
 * taxable) → rate. It is the rate of a single person with no child and no other income: a
 * reference, not the exact computation of your tax.
 */
const NEUTRAL_RATE_GRID: readonly [number, number][] = [
	[1620, 0], [1683, 0.5], [1791, 1.3], [1911, 2.1], [2042, 2.9], [2151, 3.5], [2294, 4.1], [2714, 5.3], [3107, 7.5],
	[3539, 9.9], [3983, 11.9], [4648, 13.8], [5574, 15.8], [6974, 17.9], [8711, 20], [12091, 24], [16376, 28], [25706, 33], [55062, 38]
];

export function neutralRate(monthlyBase: number): number {
	for (const [ceiling, rate] of NEUTRAL_RATE_GRID) if (monthlyBase < ceiling) return rate;
	return 43;
}

/**
 * One year of withholding as the income-tax estimate sees it (Impôt page, incomeTax.svelte.ts):
 * the alert and the automatic provision follow it for the months of that year.
 */
export interface PortageYearTax {
	year: number;
	/** Estimated tax of the year (the household's in a couple). */
	tax: number;
	/** Withheld so far (payslips read, estimated missing months, the months before them), and still to come at the current rate until December. */
	withheldSoFar: number;
	withheldToCome: number;
	/** Tax − everything withheld: > 0 to pay from September of the next year, < 0 refunded in the summer. */
	balance: number;
	/** Paid in four instalments (September → December) when over 300 €. */
	instalments: number;
	/** Rate on the months left that brings the balance to zero, null when no month is left. */
	rateToAvoid: number | null;
	/** Average rate the portage salaries of the year should carry for their share of the tax (what is withheld elsewhere taken off). */
	portageRate: number | null;
	/**
	 * Taxable income counted, by source; `portage` = the payslips read, `estimated` = past months
	 * without a payslip (counted like the month before), `projected` = months still to come, until December.
	 */
	income: { before: number; benefits: number; portage: number; estimated: number; projected: number; partner: number; other: number };
	estimatedMonths: number;
	/** Part of `withheldSoFar` that belongs to the estimated months. */
	withheldEstimated: number;
	projectedMonths: number;
	/** Part of the tax due to the other income (it may pay its own instalments: left out of the portage's provision). */
	otherTax: number;
	household: { couple: boolean; children: number };
	/** Last payslip when the estimate stops before December (no payslip for three months: contract probably over). */
	stoppedAt: string | null;
	/** The scale is the year's own (false: the closest year the app knows). */
	exactRules: boolean;
}

/** One estimate per income year with payslips. */
export type PortageYears = ReadonlyMap<number, PortageYearTax>;

/** Balance under which the withholding is said to match the year (€). */
export const YEAR_TOLERANCE = 150;

type Withheld = Payslip & { pas: NonNullable<Payslip['pas']> };

const withRateSorted = (payslips: readonly Payslip[]): Withheld[] => payslips.filter((p): p is Withheld => !!p.pas && p.pas.taux >= 0).sort((a, b) => a.mois.localeCompare(b.mois));

/** The last payslip with withholding. */
export const lastWithholding = (payslips: readonly Payslip[]): Withheld | undefined => withRateSorted(payslips).at(-1);

/** The rate change between the last two payslips, null when the rate did not move. */
export function lastRateChange(payslips: readonly Payslip[]): { from: number; to: number; month: string; base: number } | null {
	const sorted = withRateSorted(payslips);
	const last = sorted.at(-1);
	const prev = sorted.at(-2);
	if (!last || !prev || Math.abs(last.pas.taux - prev.pas.taux) < 0.05) return null;
	return { from: prev.pas.taux, to: last.pas.taux, month: last.mois, base: taxableBase(last) };
}

export interface TaxAlert {
	niveau: 'alerte' | 'info';
	titre: string;
	detail: string;
	/** Drawn from the year's estimate (the page can show its bars instead of the detail). */
	annee?: boolean;
}

const pct = (n: number) => `${n.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;
const eur = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} €`;
/** Rate gap compared to a threshold without rounding error (5.3 − 3.3 = 1.9999…). */
const reaches = (gap: number, threshold: number) => gap + 1e-9 >= threshold;

/** Net taxable amount of the month: base from the payslip, else amount ÷ rate (old imports). */
export const taxableBase = (p: Payslip) => (p.pas ? (p.pas.base ?? (p.pas.taux > 0 ? p.pas.montant / (p.pas.taux / 100) : 0)) : 0);

export type TargetSource = 'manuel' | 'annee' | 'neutre';

/** Rate the provision aims at for a month: typed by hand, else the average rate of the month's year when it is estimated, else the neutral rate of the last salary. */
function monthTarget(data: PortageData, month: string, years?: PortageYears | null): { rate: number; source: TargetSource } | undefined {
	if (data.impot?.taux !== undefined) return { rate: data.impot.taux, source: 'manuel' };
	const year = years?.get(Number(month.slice(0, 4)));
	if (year && year.portageRate !== null) return { rate: year.portageRate, source: 'annee' };
	const last = lastWithholding(data.paies);
	const b = last ? taxableBase(last) : 0;
	return b > 0 ? { rate: neutralRate(b), source: 'neutre' } : undefined;
}

/** Target of the last payslip's month, and where it comes from (typed by hand, the year's estimate, the neutral rate). */
export function lastTarget(data: PortageData, years?: PortageYears | null): { rate: number; source: TargetSource } | undefined {
	const last = lastWithholding(data.paies);
	return last ? monthTarget(data, last.mois, years) : data.impot?.taux !== undefined ? { rate: data.impot.taux, source: 'manuel' } : undefined;
}

/** Target rate of the provision (that of the last payslip's month). */
export function targetRate(data: PortageData, years?: PortageYears | null): number | undefined {
	return lastTarget(data, years)?.rate;
}

export interface PortageTaxProvision {
	mois: string;
	base: number;
	tauxPreleve: number;
	tauxVise: number;
	/** Set aside (> 0), or given back (< 0) when the month withheld more than the year needs. */
	montant: number;
}

/**
 * Tax not withheld yet, to set aside every month.
 * - Months of an estimated year: (the year's average rate − withheld rate) × net taxable, counted
 *   as a running total over the year that never goes below zero. A month withheld above the
 *   average gives back what earlier months set aside, so the year's total is what September will
 *   ask (nothing when the year is refunded): the tax is never counted twice.
 * - Otherwise: from a 2-point gap with the neutral rate of the last salary, from 0.1 point with a
 *   rate typed by hand (which also wins over the year's).
 */
export function portageTaxProvisions(data: PortageData, years?: PortageYears | null): PortageTaxProvision[] {
	if (data.impot?.provision === false) return [];
	const out: PortageTaxProvision[] = [];
	const running = new Map<number, number>();
	const booked = new Map<number, number>();
	for (const p of [...data.paies].sort((a, b) => a.mois.localeCompare(b.mois))) {
		const base = taxableBase(p);
		const target = monthTarget(data, p.mois, years);
		if (!p.pas || base <= 0 || !target) continue;
		if (target.source === 'annee') {
			const y = Number(p.mois.slice(0, 4));
			const total = (running.get(y) ?? 0) + ((target.rate - p.pas.taux) / 100) * base;
			running.set(y, total);
			const amount = r2(Math.max(0, total) - (booked.get(y) ?? 0));
			if (Math.abs(amount) < 1) continue;
			booked.set(y, r2((booked.get(y) ?? 0) + amount));
			out.push({ mois: p.mois, base: r2(base), tauxPreleve: p.pas.taux, tauxVise: target.rate, montant: amount });
			continue;
		}
		if (!reaches(target.rate - p.pas.taux, target.source === 'manuel' ? 0.1 : 2)) continue;
		out.push({ mois: p.mois, base: r2(base), tauxPreleve: p.pas.taux, tauxVise: target.rate, montant: r2(((target.rate - p.pas.taux) / 100) * base) });
	}
	return out;
}

/**
 * Withholding tax, from the payslips: rate change (increase = alert, decrease = info) and rate
 * too low for the current salary (gap ≥ 2 points with the neutral rate) → regularisation to
 * expect (August to December of the next year; the reminder avoids counting it twice).
 */
export function taxAlerts(payslips: Payslip[], opts: { provisions?: PortageTaxProvision[]; aujourdhui?: string; years?: PortageYears | null } = {}): TaxAlert[] {
	const withRate = payslips.filter((p) => p.pas && p.pas.taux >= 0).sort((a, b) => a.mois.localeCompare(b.mois));
	const last = withRate[withRate.length - 1];
	if (!last?.pas) return [];
	const prev = withRate[withRate.length - 2];
	const base = taxableBase;
	const out: TaxAlert[] = [];
	const today = opts.aujourdhui ?? todayIso();
	const byYear = new Map<number, number>();
	for (const pr of opts.provisions ?? []) {
		const year = Number(pr.mois.slice(0, 4));
		byYear.set(year, (byYear.get(year) ?? 0) + pr.montant);
	}
	for (const [year, total] of byYear) {
		if (today >= `${year + 1}-08-01` && today <= `${year + 1}-12-31`) {
			out.push({
				niveau: 'info',
				titre: `Régularisation de ton impôt ${year} : ${eur(total)} déjà mis de côté`,
				detail: `Ton budget a provisionné ${eur(total)} en ${year}. Quand la régularisation sera prélevée (souvent en septembre), exclus cette opération du budget : sinon la même dépense compte deux fois.`
			});
		}
	}
	const estimate = opts.years?.get(Number(last.mois.slice(0, 4)));
	if (estimate) {
		out.push(yearAlert(estimate, last.pas.taux, (opts.provisions ?? []).filter((x) => x.mois.startsWith(`${estimate.year}-`)).reduce((s, x) => s + x.montant, 0), lastRateChange(payslips)));
		return out;
	}
	if (prev?.pas && Math.abs(last.pas.taux - prev.pas.taux) >= 0.05) {
		const rising = last.pas.taux > prev.pas.taux;
		out.push({
			niveau: rising ? 'alerte' : 'info',
			titre: `Taux de prélèvement en ${rising ? 'hausse' : 'baisse'} : ${pct(prev.pas.taux)} → ${pct(last.pas.taux)}`,
			detail: `Depuis ${monthName(last.mois)} : environ ${eur((Math.abs(last.pas.taux - prev.pas.taux) / 100) * base(last))} ${rising ? 'de moins' : 'de plus'} sur ton net chaque mois.`
		});
	}
	const b = base(last);
	const neutral = neutralRate(b);
	if (b > 0 && reaches(neutral - last.pas.taux, 2)) {
		const gap = ((neutral - last.pas.taux) / 100) * b;
		const lastProvision = opts.provisions?.find((x) => x.mois === last.mois);
		const monthsLeft = 12 - Number(last.mois.slice(5, 7)) + 1;
		const year = Number(last.mois.slice(0, 4));
		out.push({
			niveau: 'alerte',
			titre: `Taux de prélèvement bas pour ton salaire actuel : ${pct(last.pas.taux)}`,
			detail: `Appliqué à ${eur(b)} imposables par mois, alors que le taux neutre (célibataire sans enfant, grille 2025) serait d'environ ${pct(neutral)}. Écart ≈ ${eur(gap)} par mois : si ton salaire reste à ce niveau, prévois une régularisation en septembre ${year + 1} (≈ ${eur(gap * monthsLeft)} pour ${monthName(last.mois)} à décembre ${year}). Tu peux actualiser ton taux sur impots.gouv.fr.${lastProvision ? ` Ton budget en tient déjà compte : ${eur(lastProvision.montant)} mis de côté pour ${monthName(last.mois)}.` : ''}`
		});
	}
	return out;
}

/** When the balance is settled: refunded in the summer, paid in September or in four instalments. */
export function settlementText(y: Pick<PortageYearTax, 'year' | 'balance' | 'instalments'>): string {
	const next = y.year + 1;
	if (y.balance < 0) return `à l'été ${next}`;
	return y.instalments > 1 ? `de septembre à décembre ${next}` : `en septembre ${next}`;
}

/** « dont 1 mois estimé et 2 mois projetés jusqu'en décembre ». */
function monthsNote(y: PortageYearTax): string {
	const parts = [
		y.estimatedMonths ? `${y.estimatedMonths} mois estimé${y.estimatedMonths > 1 ? 's' : ''} (sans fiche de paie)` : '',
		y.projectedMonths ? `${y.projectedMonths} mois projeté${y.projectedMonths > 1 ? 's' : ''} jusqu'en décembre` : ''
	].filter(Boolean);
	return parts.length ? ` dont ${parts.join(' et ')}` : '';
}

/** What the estimate counts, in words: « salaire avant le portage 15 430 €, portage 28 813 € dont 3 mois projetés ». */
function yearIncomeText(y: PortageYearTax): string {
	const parts = [
		y.income.before > 0 ? `salaire avant le portage ${eur(y.income.before)}` : '',
		y.income.benefits > 0 ? `chômage ${eur(y.income.benefits)}` : '',
		`portage ${eur(y.income.portage + y.income.estimated + y.income.projected)}${monthsNote(y)}`,
		y.income.partner > 0 ? `salaire du conjoint ${eur(y.income.partner)}` : '',
		y.income.other > 0 ? `autres revenus ${eur(y.income.other)}` : ''
	];
	return parts.filter(Boolean).join(', ');
}

/** The household the estimate assumes (set on the Impôt page). */
export function householdText(h: PortageYearTax['household']): string {
	return `${h.couple ? 'couple' : 'célibataire'}, ${h.children ? `${h.children} enfant${h.children > 1 ? 's' : ''}` : 'sans enfant'}`;
}

/** The year's alert: to pay, refunded, or matching; with the rate change of the last payslip, the rate that clears the year and what the budget set aside. */
export function yearAlert(y: PortageYearTax, rate: number, provisioned: number, change: { from: number; to: number; month: string } | null = null): TaxAlert {
	const when = settlementText(y);
	const notes = [
		change ? `Ton taux est passé de ${pct(change.from)} à ${pct(change.to)} en ${monthName(change.month)}.` : '',
		`Impôt ${y.year} estimé ≈ ${eur(y.tax)} sur ${y.household.couple ? 'les revenus du foyer' : 'tout ton revenu imposable'} de l'année (${yearIncomeText(y)} ; foyer ${householdText(y.household)}, à régler sur la page Impôt).`,
		y.projectedMonths > 0 ? `Déjà prélevé ${eur(y.withheldSoFar)}, encore ≈ ${eur(y.withheldToCome)} d'ici décembre à ${pct(rate)}.` : `Prélevé sur l'année : ${eur(y.withheldSoFar)}.`,
		y.stoppedAt ? `Pas de fiche de paie après ${monthName(y.stoppedAt)} : l'estimation s'arrête là.` : '',
		y.otherTax > 0 ? `Dont ≈ ${eur(y.otherTax)} sur tes autres revenus, hors provision du portage.` : '',
		y.exactRules ? '' : `Barème ${y.year} pas encore dans l'app : estimation sur le plus proche.`
	];
	if (y.balance > YEAR_TOLERANCE) {
		const advice = y.rateToAvoid === null ? '' : y.rateToAvoid === 0 ? 'Plus aucun prélèvement ne serait nécessaire d’ici décembre.' : `Pour ne rien devoir, passe ton taux à ≈ ${pct(y.rateToAvoid)} sur impots.gouv.fr.`;
		return {
			annee: true,
			niveau: 'alerte',
			titre: `Prélèvement trop bas pour ton année ${y.year} : ≈ ${eur(y.balance)} à payer ${when}`,
			detail: [...notes, advice, provisioned > 0 ? `Ton budget a déjà mis de côté ${eur(provisioned)}.` : ''].filter(Boolean).join(' ')
		};
	}
	if (y.balance < -YEAR_TOLERANCE) {
		return {
			annee: true,
			niveau: 'info',
			titre: `Prélèvement trop haut pour ton année ${y.year} : ≈ ${eur(-y.balance)} remboursés ${when}`,
			detail: [...notes, y.rateToAvoid !== null ? `Un taux de ≈ ${pct(y.rateToAvoid)} suffirait d'ici décembre.` : ''].filter(Boolean).join(' ')
		};
	}
	return {
		annee: true,
		niveau: 'info',
		titre: `Ton taux colle à ton année ${y.year} : écart ≈ ${eur(Math.abs(y.balance))}`,
		detail: notes.filter(Boolean).join(' ')
	};
}

/* ---------- Merging an imported document ---------- */

/**
 * Two activity statements as one: the header of the newer, the months of both (the newer wins on a
 * month they share). A statement holds one calendar year: without this, importing January's would
 * drop the reserve set aside the year before.
 */
export function mergeStatements(current: ActivityStatement | undefined, incoming: ActivityStatement): ActivityStatement {
	if (!current) return incoming;
	const [older, newer] = current.periode > incoming.periode ? [incoming, current] : [current, incoming];
	const months = new Map(older.mois.map((m) => [m.mois, m]));
	for (const m of newer.mois) months.set(m.mois, m);
	return { ...newer, mois: [...months.values()].sort((a, b) => a.mois.localeCompare(b.mois)) };
}

/** Adds (or replaces) a document; returns a readable summary. */
export function mergePortageDocument(data: PortageData, doc: { type: 'compte'; v: ActivityStatement } | { type: 'paie'; v: Payslip } | { type: 'ndf'; v: ExpenseReport }): { data: PortageData; resume: string } {
	if (doc.type === 'compte') {
		const merged = mergeStatements(data.compte, doc.v);
		const added = merged.mois.length - (data.compte?.mois.length ?? 0);
		if (data.compte && data.compte.periode > doc.v.periode) return { data: { ...data, compte: merged }, resume: `Compte d'activité ${monthName(doc.v.periode)} : ${added > 0 ? `${added} mois ajouté${added > 1 ? 's' : ''}` : 'rien de nouveau (un plus récent est déjà là)'}` };
		return { data: { ...data, compte: merged }, resume: `Compte d'activité ${monthName(doc.v.periode)} : ${doc.v.mois.length} mois` };
	}
	if (doc.type === 'paie') {
		return { data: { ...data, paies: [...data.paies.filter((p) => p.mois !== doc.v.mois), doc.v].sort((a, b) => a.mois.localeCompare(b.mois)) }, resume: `Fiche de paie ${monthName(doc.v.mois)} : ${doc.v.netPaye.toLocaleString('fr-FR')} € net` };
	}
	return {
		data: { ...data, notes: [...data.notes.filter((n) => n.numero !== doc.v.numero && !(n.numero.startsWith('lucca:') && n.mois === doc.v.mois)), doc.v].sort((a, b) => a.mois.localeCompare(b.mois)) },
		resume: `Note de frais ${monthName(doc.v.mois)} : ${doc.v.lignes.length} ligne(s), ${doc.v.total.toLocaleString('fr-FR')} €`
	};
}

/**
 * The document is already in the tab: same payslip month, same expense report number, or an
 * activity statement no newer than the one held. A document fetched from the portal is then left
 * alone (#244): the portal's expense report lacks the foreign amounts and the status a manual
 * import of the expense module's PDF gives.
 */
export function isKnownDocument(data: PortageData, doc: { type: 'compte'; v: ActivityStatement } | { type: 'paie'; v: Payslip } | { type: 'ndf'; v: ExpenseReport }): boolean {
	if (doc.type === 'paie') return data.paies.some((p) => p.mois === doc.v.mois);
	if (doc.type === 'ndf') return data.notes.some((n) => n.numero === doc.v.numero);
	return !!data.compte && data.compte.periode >= doc.v.periode;
}

/** Reads a PDF already extracted into lines: type recognised, then the document. */
export function readPortageDocument(pages: PdfLine[][]): { type: 'compte'; v: ActivityStatement } | { type: 'paie'; v: Payslip } | { type: 'ndf'; v: ExpenseReport } | { error: string } {
	const type = portageDocumentType(pages);
	if (type === 'compte') {
		const v = parseActivityStatement(pages);
		return 'error' in v ? v : { type, v };
	}
	if (type === 'paie') {
		const v = parsePayslip(pages);
		return 'error' in v ? v : { type, v };
	}
	if (type === 'ndf') {
		const v = parseExpenseReport(pages);
		return 'error' in v ? v : { type, v };
	}
	return { error: 'document non reconnu (compte d’activité, fiche de paie ou note de frais InfoPortage attendus)' };
}
