/**
 * Assurance Maladie (ameli) reimbursements (#284): reading the pages of the ameli account (list of
 * payments, detail of a payment), keeping them between reads, and what the app shows from them
 * (what was paid back, the deductibles of the year against their yearly cap).
 */

export interface AmeliAct {
	nature: string;
	/** What the care cost. */
	paid?: number;
	/** Reimbursement basis. */
	base?: number;
	/** Rate, in % of the basis. */
	rate?: number;
	/** Paid back (negative: a deductible kept back). */
	refunded: number;
}

export interface AmeliPayment {
	/** Stable key: day, amount, label and rank of the day. */
	key: string;
	date: string;
	label: string;
	amount: number;
	/** Paid to the insured (on the bank account) rather than to a health professional. */
	toInsured: boolean;
	payee?: string;
	careDate?: string;
	beneficiary?: string;
	acts: AmeliAct[];
	/** Name of the payment's PDF in the vault. */
	pdf?: string;
	/** Its detail was read (an empty `acts` is then final). */
	detailRead?: boolean;
}

/** A row of the payments list, with what its detail and PDF are fetched with (valid in that session only). */
export interface AmeliRow {
	date: string;
	label: string;
	amount: number;
	detail?: { id: string; nature: string; group: string; index: string };
	pdfPath?: string;
}

/** A document of the ameli account kept in the vault (#287). */
export interface AmeliDoc {
	key: string;
	kind: 'releve' | 'attestation';
	/** Month of a statement (AAAA-MM), day a certificate was made (AAAA-MM-JJ). */
	period: string;
	/** ameli's kind of statement (ReleveSoinsIJ, ReleveRente…). */
	type?: string;
	/** Name of the PDF in the vault. */
	pdf?: string;
}

export interface AmeliData {
	payments: AmeliPayment[];
	documents?: AmeliDoc[];
	readAt?: string;
}

export const emptyAmeli = (): AmeliData => ({ payments: [], documents: [] });

export const isDocKey = (k: unknown): k is string => typeof k === 'string' && /^(releve\|\d{4}-\d{2}\|[A-Za-z]{1,40}\|\d{1,3}|attestation\|\d{4}-\d{2}-\d{2})$/.test(k);

/** Vault name of a document's PDF. */
export const docPdfName = (key: string): string => `ameli/documents/${key.replace(/[^a-zA-Z0-9-]+/g, '_')}.pdf`;

/** Documents announced by the script added to the known ones; the keys still without PDF are asked for. */
export function mergeDocs(old: readonly AmeliDoc[], announced: readonly AmeliDoc[]): { documents: AmeliDoc[]; need: string[] } {
	const byKey = new Map(old.map((d) => [d.key, d]));
	for (const d of announced) byKey.set(d.key, { ...d, ...(byKey.get(d.key)?.pdf ? { pdf: byKey.get(d.key)!.pdf } : {}) });
	const documents = [...byKey.values()].sort((a, b) => b.period.localeCompare(a.period) || a.key.localeCompare(b.key));
	return { documents, need: announced.filter((d) => !byKey.get(d.key)?.pdf).map((d) => d.key) };
}

/** « 202610 » or « 2026-10 » → « 2026-10 ». */
export function monthOf(v: unknown): string | null {
	const m = /^(\d{4})-?(\d{2})$/.exec(String(v ?? ''));
	return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${m[1]}-${m[2]}` : null;
}

/** What the browser script still has to fetch for a payment: its detail page and its PDF (paths of assure.ameli.fr). */
export interface AmeliNeed {
	key: string;
	detail?: string;
	pdf?: string;
}

const detailPath = (d: NonNullable<AmeliRow['detail']>) =>
	`/PortailAS/paiements.do?actionEvt=chargerDetailPaiements&idPaiement=${encodeURIComponent(d.id)}&naturePaiement=${encodeURIComponent(d.nature)}&indexGroupe=${encodeURIComponent(d.group)}&indexPaiement=${encodeURIComponent(d.index)}`;

/**
 * A window of the payments list sent by the browser script: its rows replace the payments of those
 * days (what was already read of a payment is kept), and the details and PDFs still missing are
 * asked for.
 */
export function mergeWindow(old: readonly AmeliPayment[], rows: readonly AmeliRow[], from: string, to: string): { payments: AmeliPayment[]; need: AmeliNeed[] } {
	const keys = rowKeys(rows);
	const byKey = new Map(old.map((p) => [p.key, p]));
	const need: AmeliNeed[] = [];
	const fresh = rows.map((r, i): AmeliPayment => {
		const key = keys[i]!;
		const prev = byKey.get(key);
		const p: AmeliPayment = { ...(prev ?? { acts: [] }), key, date: r.date, label: r.label, amount: r.amount, toInsured: isToInsured(r.label) && !/TIERS/i.test(r.detail?.nature ?? '') };
		const n: AmeliNeed = { key, ...(r.detail && !p.detailRead ? { detail: detailPath(r.detail) } : {}), ...(r.pdfPath && !p.pdf ? { pdf: r.pdfPath } : {}) };
		if (n.detail || n.pdf) need.push(n);
		return p;
	});
	const freshKeys = new Set(fresh.map((p) => p.key));
	const kept = old.filter((p) => !freshKeys.has(p.key) && (p.date < from || p.date > to));
	return { payments: [...kept, ...fresh].sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key)), need };
}

const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", eacute: 'é', egrave: 'è', ecirc: 'ê', agrave: 'à', acirc: 'â', ccedil: 'ç', ocirc: 'ô', ucirc: 'û', ugrave: 'ù', icirc: 'î', iuml: 'ï', euro: '€', Eacute: 'É', rsquo: '’' };

export function decodeEntities(s: string): string {
	return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
		if (e[0] === '#') {
			const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
			return Number.isFinite(code) ? String.fromCodePoint(code) : m;
		}
		return ENTITIES[e] ?? m;
	});
}

/** Text of an HTML fragment: tags removed, entities decoded, spaces folded. */
export const textOf = (html: string): string => decodeEntities(html.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

/** « 1 234,56 € » → 1234.56; « -2,00 € » → -2. */
export function euros(text: string): number | undefined {
	const m = /(-?\s?\d[\d\s.]*(?:,\d{1,2})?)\s*(?:€|euros?)/i.exec(text.replace(/ | /g, ' '));
	if (!m) return undefined;
	const n = Number(m[1]!.replace(/[\s.]/g, '').replace(',', '.'));
	return Number.isFinite(n) ? n : undefined;
}

const frDay = (text: string): string | undefined => {
	const m = /(\d{2})\/(\d{2})\/(\d{4})/.exec(text);
	return m ? `${m[3]}-${m[2]}-${m[1]}` : undefined;
};

const MONTHS = ['janv', 'fevr', 'mars', 'avr', 'mai', 'juin', 'juil', 'aout', 'sept', 'oct', 'nov', 'dec'];
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** « nov. », « novembre », « févr. » → 1..12. */
export function monthNumber(text: string): number | null {
	const w = fold(text).replace(/[^a-z]/g, '');
	if (!w) return null;
	const i = MONTHS.findIndex((m) => w.startsWith(m) || (w.length >= 3 && m.startsWith(w)));
	return i < 0 ? null : i + 1;
}

/** The elements opened by `<li` in a list fragment, each with its HTML. */
const listItems = (html: string): string[] => html.split(/<li\b/i).slice(1).map((s) => '<li' + s);
const attr = (tag: string, name: string): string | undefined => {
	const m = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag);
	return m ? decodeEntities(m[1]!) : undefined;
};
const classBlock = (html: string, cls: string): string | undefined => {
	const m = new RegExp(`<(\\w+)[^>]*class="[^"]*\\b${cls}\\b[^"]*"[^>]*>([\\s\\S]*?)</\\1>`, 'i').exec(html);
	return m ? m[2] : undefined;
};

/**
 * `paiements.do?actionEvt=afficherPaiements` → `tableauPaiement`: rows grouped under month
 * headers (« novembre 2026 »), each with its day, label, amount, the arguments of its detail and
 * the link of its PDF.
 */
export function parsePaymentRows(html: string): AmeliRow[] {
	let year: number | null = null;
	let month: number | null = null;
	const rows: AmeliRow[] = [];
	for (const li of listItems(html)) {
		const open = /^<li[^>]*>/i.exec(li)?.[0] ?? '';
		const cls = attr(open, 'class') ?? '';
		if (/\browdate\b/.test(cls)) {
			const head = textOf(classBlock(li, 'mois') ?? '');
			const y = /(\d{4})/.exec(head);
			month = monthNumber(head);
			year = y ? Number(y[1]) : year;
			continue;
		}
		if (!/\browitem\b/.test(cls)) continue;
		const day = Number(textOf(classBlock(li, 'jour') ?? ''));
		const m = monthNumber(textOf(classBlock(li, 'mois') ?? '')) ?? month;
		const label = textOf(classBlock(li, 'col-label') ?? '');
		const amount = euros(textOf(li.slice(li.search(/col-montant/i))));
		if (!year || !m || !(day >= 1 && day <= 31) || !label || amount === undefined) continue;
		const y = month && m > month ? year - 1 : year;
		const args = /ChargerDetailPaiement\s*\(\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'(\d+)'\s*,\s*'(\d+)'/.exec(attr(open, 'onclick') ?? '');
		const href = /<a[^>]*class="[^"]*downdetail[^"]*"[^>]*>/i.exec(li)?.[0];
		const pdfPath = href ? attr(href, 'href') : undefined;
		rows.push({
			date: `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
			label,
			amount,
			...(args ? { detail: { id: args[1]!, nature: args[2]!, group: args[3]!, index: args[4]! } } : {}),
			...(pdfPath && pdfPath.startsWith('/PortailAS/') ? { pdfPath } : {})
		});
	}
	return rows;
}

/**
 * `paiements.do?actionEvt=chargerDetailPaiements` (XML around HTML): to whom and when it was
 * paid, the care date and the person cared for, one line per act (cost, basis, rate, paid back),
 * the deductibles as negative lines.
 */
export function parsePaymentDetail(raw: string): Pick<AmeliPayment, 'payee' | 'careDate' | 'beneficiary' | 'acts'> {
	const html = decodeEntities(raw.replace(/<!\[CDATA\[|\]\]>/g, ''));
	const head = textOf(/<h2[^>]*>([\s\S]*?)<\/h2>/i.exec(html)?.[1] ?? '');
	const payee = /effectu[ée]\s+(?:à|a|au|aux)\s+(.+?)\s+le\s+\d{2}\/\d{2}\/\d{4}/i.exec(head)?.[1]?.trim();
	const h3 = /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(html)?.[1] ?? '';
	const careDate = [...textOf(h3).matchAll(/\d{2}\/\d{2}\/\d{4}/g)].map((m) => frDay(m[0])!).sort().at(-1);
	const beneficiary = textOf(/<span[^>]*>([\s\S]*?)<\/span>/i.exec(h3)?.[1] ?? '').replace(/\d{2}\/\d{2}\/\d{4}/, '').trim() || undefined;
	const acts: AmeliAct[] = [];
	for (const tr of html.split(/<tr\b/i).slice(1)) {
		const nature = textOf(classBlock(tr, 'naturePrestation') ?? '');
		if (!nature) continue;
		const cells = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => textOf(c[1]!));
		const [, paid, base, rate, refunded] = cells;
		const back = euros(refunded ?? '');
		if (back === undefined) continue;
		const pct = /(\d+(?:,\d+)?)\s*%/.exec(rate ?? '');
		const p = euros(paid ?? '');
		const b = euros(base ?? '');
		acts.push({ nature, refunded: back, ...(p !== undefined ? { paid: p } : {}), ...(b !== undefined ? { base: b } : {}), ...(pct ? { rate: Number(pct[1]!.replace(',', '.')) } : {}) });
	}
	return { ...(payee ? { payee } : {}), ...(careDate ? { careDate } : {}), ...(beneficiary ? { beneficiary } : {}), acts };
}

/** The payment is for the insured (on the bank account): its label says so. */
export const isToInsured = (label: string): boolean => /assur[ée]|vers[ée] (?:à|a) vous|remboursement/i.test(label) && !/tiers|professionnel|[ée]tablissement/i.test(label);

/** Keys of the rows: day, amount and label, with their rank when a day has twins. */
export function rowKeys(rows: readonly Pick<AmeliRow, 'date' | 'amount' | 'label'>[]): string[] {
	const seen = new Map<string, number>();
	return rows.map((r) => {
		const base = `${r.date}|${r.amount.toFixed(2)}|${fold(r.label).replace(/[^a-z]+/g, '-')}`;
		const n = (seen.get(base) ?? 0) + 1;
		seen.set(base, n);
		return n > 1 ? `${base}|${n}` : base;
	});
}

/** The day of the care. Details read before #377 can hold a birth date: anything over two years before the payment is ignored. */
export function careDayOf(p: Pick<AmeliPayment, 'date' | 'careDate'>): string | undefined {
	if (!p.careDate) return undefined;
	const gap = Math.round((Date.parse(`${p.date}T12:00:00Z`) - Date.parse(`${p.careDate}T12:00:00Z`)) / 86_400_000);
	return gap >= -1 && gap <= 730 ? p.careDate : undefined;
}

export const isDeductible = (a: AmeliAct): boolean => a.refunded < 0 || /franchise|participation|forfait/i.test(a.nature);

/** Yearly cap of each kind of deductible (medical deductibles; flat contributions). */
export const DEDUCTIBLE_CAP = 50;

export interface DeductibleYear {
	year: number;
	franchises: number;
	participations: number;
}

/** Deductibles kept back in a year (by care date), by kind. */
export function deductiblesOf(payments: readonly AmeliPayment[], year: number): DeductibleYear {
	let franchises = 0;
	let participations = 0;
	for (const p of payments) {
		if (Number((careDayOf(p) ?? p.date).slice(0, 4)) !== year) continue;
		for (const a of p.acts) {
			if (!isDeductible(a)) continue;
			const v = Math.abs(a.refunded);
			if (/participation|forfait/i.test(a.nature)) participations += v;
			else franchises += v;
		}
	}
	return { year, franchises: Math.round(franchises * 100) / 100, participations: Math.round(participations * 100) / 100 };
}

/** What the Sécu paid in a year (by payment date), to the insured and to health professionals. */
export function paidInYear(payments: readonly AmeliPayment[], year: number): { toInsured: number; toOthers: number; count: number } {
	let toInsured = 0;
	let toOthers = 0;
	let count = 0;
	for (const p of payments) {
		if (Number(p.date.slice(0, 4)) !== year) continue;
		count++;
		if (p.toInsured) toInsured += p.amount;
		else toOthers += p.amount;
	}
	return { toInsured: Math.round(toInsured * 100) / 100, toOthers: Math.round(toOthers * 100) / 100, count };
}

/** Days between two ISO days. */
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000);

/** Bank credit of a payment to the insured: same amount, labelled by the health insurance, within 6 days. */
export function bankCreditOf<T extends { booking_date?: string; remittance_information: string[] }>(p: AmeliPayment, txs: readonly T[], amountOf: (t: T) => number): T | null {
	if (!p.toInsured) return null;
	return (
		txs.find((t) => {
			const d = t.booking_date;
			return !!d && Math.abs(amountOf(t) - p.amount) < 0.005 && daysBetween(d, p.date) >= 0 && daysBetween(d, p.date) <= 6 && /cpam|ameli|assurance maladie|c\.?p\.?a\.?m|caisse prim/i.test(t.remittance_information.join(' '));
		}) ?? null
	);
}

/** What a care cost: the costs of its acts, deductibles left out; null when ameli gave none. */
export function careCost(p: Pick<AmeliPayment, 'acts'>): number | null {
	const costs = p.acts.filter((a) => !isDeductible(a) && a.paid !== undefined);
	return costs.length ? Math.round(costs.reduce((s, a) => s + a.paid!, 0) * 100) / 100 : null;
}

export interface CareLink {
	payment: AmeliPayment;
	cost: number;
	/** What the Sécu paid. */
	back: number;
	/** What stays at the insured's charge, before any mutuelle. */
	left: number;
	/** Deductibles of the same statement, kept back apart. */
	kept: number;
}

/**
 * Health expenses tied to the ameli payment that covers them (#377). The bank line must be the
 * full cost (the Sécu pays the insured back) or the remainder (it paid the professional directly),
 * dated from the day before the care to a week after it (without a care day, in the three weeks
 * before the payment). A payment or an expense with several
 * candidates is left out: nothing is better than a wrong figure.
 */
export function careLinks<T>(payments: readonly AmeliPayment[], spends: readonly { item: T; amount: number; day: string }[]): Map<T, CareLink> {
	const pairs: { p: AmeliPayment; s: (typeof spends)[number]; link: CareLink }[] = [];
	for (const p of payments) {
		const cost = careCost(p);
		if (cost === null) continue;
		const expected = p.toInsured ? cost : cost - p.amount;
		const back = Math.round(Math.max(p.amount, p.acts.reduce((s, a) => (a.refunded > 0 ? s + a.refunded : s), 0)) * 100) / 100;
		const left = Math.round((cost - back) * 100) / 100;
		if (expected <= 0 || left < 0) continue;
		const kept = Math.round(p.acts.filter(isDeductible).reduce((s, a) => s + Math.abs(a.refunded), 0) * 100) / 100;
		const care = careDayOf(p);
		for (const s of spends) {
			const gap = care ? daysBetween(s.day, care) : daysBetween(s.day, p.date);
			if (Math.abs(s.amount - expected) < 0.005 && (care ? gap >= -1 && gap <= 7 : gap >= -21 && gap <= 1)) pairs.push({ p, s, link: { payment: p, cost, back, left, kept } });
		}
	}
	const once = <K,>(keys: K[]) => {
		const n = new Map<K, number>();
		for (const k of keys) n.set(k, (n.get(k) ?? 0) + 1);
		return n;
	};
	const byPayment = once(pairs.map((x) => x.p));
	const bySpend = once(pairs.map((x) => x.s));
	return new Map(pairs.filter((x) => byPayment.get(x.p) === 1 && bySpend.get(x.s) === 1).map((x) => [x.s.item, x.link]));
}

/** Employers and insurers want a recent certificate of rights, usually under 3 months old (#378). */
export function certificateIsOld(period: string, today: string): boolean {
	const [y, m, d] = period.split('-').map(Number);
	return today > new Date(Date.UTC(y!, m! - 1 + 3, d!)).toISOString().slice(0, 10);
}

/** Vault name of a payment's PDF. */
export const paymentPdfName = (key: string): string => `ameli/paiements/${key.replace(/[^a-zA-Z0-9-]+/g, '_')}.pdf`;

export interface HealthYear {
	year: number;
	toInsured: number;
	toOthers: number;
	deductibles: number;
	count: number;
}

/** One entry per year with payments, oldest first (#286). */
export function healthYears(payments: readonly AmeliPayment[]): HealthYear[] {
	const years = [...new Set(payments.map((p) => Number(p.date.slice(0, 4))))].filter((y) => y > 1990).sort((a, b) => a - b);
	return years.map((year) => {
		const paid = paidInYear(payments, year);
		const d = deductiblesOf(payments, year);
		return { year, ...paid, deductibles: Math.round((d.franchises + d.participations) * 100) / 100 };
	});
}

export interface HealthMonth {
	paid: number;
	toInsured: number;
	deductibles: number;
	yearPaid: number;
	yearDeductibles: number;
}

/** The Santé line of the monthly report (#299): the month (by payment date) and the year up to that month; null when nothing was paid. */
export function healthMonth(payments: readonly AmeliPayment[], start: string, end: string): HealthMonth | null {
	let paid = 0;
	let toInsured = 0;
	let deductibles = 0;
	let yearPaid = 0;
	let yearDeductibles = 0;
	const newYear = `${end.slice(0, 4)}-01-01`;
	const from = start < newYear ? start : newYear;
	for (const p of payments) {
		const day = p.date.slice(0, 10);
		if (day < from || day > end) continue;
		const kept = p.acts.filter(isDeductible).reduce((s, a) => s + Math.abs(a.refunded), 0);
		yearPaid += p.amount;
		yearDeductibles += kept;
		if (day < start) continue;
		paid += p.amount;
		if (p.toInsured) toInsured += p.amount;
		deductibles += kept;
	}
	const r2 = (n: number) => Math.round(n * 100) / 100;
	return paid > 0 || deductibles > 0 ? { paid: r2(paid), toInsured: r2(toInsured), deductibles: r2(deductibles), yearPaid: r2(yearPaid), yearDeductibles: r2(yearDeductibles) } : null;
}
