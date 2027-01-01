/**
 * Linky meter (pure module, shared by the local server and the app): daily readings from Conso API
 * (conso.boris.sh, a free relay of Enedis' consent-based APIs), months of kWh next to the
 * electricity debits, the price really paid per kWh and the yearly adjustment of a fixed monthly
 * instalment. Readings are Wh per day; the token is a JWT whose `sub` lists the meters (PRM) it
 * opens. Import-free on purpose: the local server loads it directly (node16 resolution wants
 * `.ts` extensions the app build refuses), hence its own few day helpers.
 */

/** One day of consumption: ISO day and Wh. */
export type Reading = [day: string, wh: number];

export interface Tariff {
	/** Price of a kWh, taxes included. */
	kwh: number;
	/** Subscription per month, taxes included. */
	monthly: number;
	/** Where the figures come from, shown next to them. */
	label: string;
	/** How a price of several periods (HP/HC, Tempo) was averaged, for a tooltip. */
	detail?: string;
	/** The kWh price is an estimate (periods weighted without the home's own load curve or day colours). */
	approx?: boolean;
}

/** Regulated « Tarif bleu » base option, 6 kVA, from August 2026 (CRE): edited in the page when the contract differs. */
export const DEFAULT_TARIFF: Tariff = { kwh: 0.2001, monthly: 15.86, label: 'Tarif bleu base 6 kVA, août 2026' };

export interface LinkyData {
	/** Meter read from the token. */
	prm: string;
	readings: Reading[];
	/** Local day of the sync that brought yesterday's reading: no more call that day. */
	syncedOn?: string;
	/** Time (ms) of the last call that left yesterday missing (Enedis publishes it around 8 h). */
	triedAt?: number;
	tariff?: Tariff;
	/** Debit streams (merchant, or merchant|reference prefix) that are not electricity (gas…). */
	excluded?: string[];
	/** Streams counted as electricity although set aside by default (another contract of the invoiced supplier). */
	included?: string[];
	/** Streams marked gas by hand. */
	gasStreams?: string[];
	/** Supplier invoices read from their PDF, oldest first. */
	invoices?: StoredInvoice[];
	/** Billing chosen by hand; detected when absent. */
	billing?: Billing;
	/** Latest contract or renewal annex read from its PDF. */
	contract?: StoredContract;
	/** Gazpar meter daily readings (GRDF customer area or its Excel export), Wh per day. */
	gas?: GasMeter;
	/** Home questionnaire of the settings, for the estimated uses. */
	home?: HomeEquipment;
	/** Gas price per kWh (TTC, without subscription) typed in the settings, for the saving in €. */
	gasPrice?: number;
	/** Month (1–12) of each energy's yearly settlement set by hand; the derived date when absent. */
	regulMonths?: { gas?: number; elec?: number };
	/** Outdoor temperature on the Essentiel gas chart: across the bars; a band above them when absent. */
	tempStyle?: 'over';
	/** Oldest day asked while walking back through the daily history (see dailyHistoryWindow). */
	historyFrom?: string;
	/** The walk back met an empty or refused chunk: nothing older to ask for this meter. */
	historyDone?: boolean;
}

/** Energy of an appliance group at home; 'mixed' cooking = gas hob with an electric oven. */
export type Fuel = 'electric' | 'gas' | 'other';

/** Home questionnaire of the Énergie settings; an answer left out falls back to the curve. */
export interface HomeEquipment {
	hotWater?: Fuel;
	cooking?: Fuel | 'mixed';
	heating?: Fuel;
	dishwasher?: boolean;
	dryer?: boolean;
	/** People living at home (1–8), for the gas cooking and the hot water per person. */
	persons?: number;
	/** Living area (m², 5–1000), for the DPE benchmark. */
	surface?: number;
	/** Class of the home's DPE, typed or read from the ADEME open data. */
	dpeClass?: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G';
	/** Number of the official DPE (13 characters). */
	dpeNumber?: string;
	/** Final energy of the five DPE uses (kWh/m²/an) the official DPE gives. */
	dpeKwhM2?: number;
}

/** Keeps the known answers of a stored questionnaire. */
export function sanitizeHome(raw: unknown): HomeEquipment | undefined {
	if (!raw || typeof raw !== 'object') return undefined;
	const r = raw as Record<string, unknown>;
	const fuel = (v: unknown): v is Fuel => v === 'electric' || v === 'gas' || v === 'other';
	return {
		...(fuel(r.hotWater) ? { hotWater: r.hotWater } : {}),
		...(fuel(r.cooking) || r.cooking === 'mixed' ? { cooking: r.cooking as HomeEquipment['cooking'] } : {}),
		...(fuel(r.heating) ? { heating: r.heating } : {}),
		...(typeof r.dishwasher === 'boolean' ? { dishwasher: r.dishwasher } : {}),
		...(typeof r.dryer === 'boolean' ? { dryer: r.dryer } : {}),
		...(Number.isInteger(r.persons) && (r.persons as number) >= 1 && (r.persons as number) <= 8 ? { persons: r.persons as number } : {}),
		...(typeof r.surface === 'number' && r.surface >= 5 && r.surface <= 1000 ? { surface: Math.round(r.surface * 10) / 10 } : {}),
		...(typeof r.dpeClass === 'string' && /^[A-G]$/.test(r.dpeClass) ? { dpeClass: r.dpeClass as HomeEquipment['dpeClass'] } : {}),
		...(typeof r.dpeNumber === 'string' && /^[0-9A-Z]{13}$/.test(r.dpeNumber) ? { dpeNumber: r.dpeNumber } : {}),
		...(typeof r.dpeKwhM2 === 'number' && r.dpeKwhM2 > 0 && r.dpeKwhM2 < 2000 ? { dpeKwhM2: Math.round(r.dpeKwhM2) } : {})
	};
}


/** Average power (W) of the 48 half hours of each day, -1 where missing; off-peak hours as half-hour indexes. */
export interface LoadCurve {
	/** Meter the days belong to. */
	prm?: string;
	days: Record<string, number[]>;
	syncedOn?: string;
	triedAt?: number;
	/** Off-peak range [start, end[ in half hours from midnight (default 44 → 12: 22 h–6 h). */
	offPeak?: [number, number];
	/** Oldest day asked while walking back through the history (older days not asked yet). */
	historyFrom?: string;
	/** The walk back found HISTORY_MISSES chunks in a row without curve, or reached the kept window: nothing older to ask. */
	historyDone?: boolean;
	/** Chunks in a row found without curve while walking back (a short gap is crossed). */
	historyMisses?: number;
}

export interface GasMeter {
	/** Meter (PCE) when read from the customer area. */
	pce?: string;
	readings: Reading[];
	syncedOn?: string;
	triedAt?: number;
	/** Oldest day asked while walking back through the daily history (see dailyHistoryWindow). */
	historyFrom?: string;
	/** The walk back met an empty chunk: nothing older to ask for this meter. */
	historyDone?: boolean;
}

/** Agreed prices of the contract from `since` (same shape as pdfEnergy's EnergyContract). */
export interface StoredContract {
	supplier: string;
	number: string;
	offer?: string;
	since: string;
	option?: string;
	monthlyHT: number;
	monthlyTTC: number;
	kwh: Record<string, { ht: number; ttc: number }>;
	referenceKwh?: number;
	yearBudget?: number;
}

/** Billed on actual use every month, or a fixed instalment with a yearly adjustment. */
export type Billing = 'monthly' | 'yearly';

/** Billed kWh of a calendar month and the days it covers. */
export interface BilledMonth {
	month: string;
	kwh: number;
	days: number;
}

/** One planned instalment: month and amount. */
export interface ScheduledPayment {
	month: string;
	amount: number;
}

/** An invoice as kept: what the page needs, without the printed history. */
export interface StoredInvoice {
	/** Set on a gas invoice; electricity otherwise. */
	energy?: 'gas';
	supplier: string;
	number: string;
	date: string;
	debitDate?: string;
	total: number;
	from: string;
	to: string;
	kwh: number;
	kwhPrice: number;
	monthly: number;
	nextInvoice?: string;
	/** Supply price of a kWh excl. taxes per tariff option, to compare with the contract. */
	supplyHT?: Record<string, number>;
	subscriptionYearHT?: number;
	/** Gas: kWh per calendar month from the meter index rows. */
	months?: BilledMonth[];
	/** Instalments planned until the next invoice. */
	schedule?: ScheduledPayment[];
}

/** Days kept on first sync (Enedis keeps three years; two cover a full comparison). */
export const FIRST_SYNC_DAYS = 730;
/** Longest window per Conso API call. */
export const WINDOW_DAYS = 365;
/** Days of daily readings reached by the walk back (Enedis and GRDF keep three years). */
export const DAILY_HISTORY_DAYS = 1095;

/** Where the walk back through a meter's daily readings stands. */
export interface DailyHistory {
	readings: readonly Reading[];
	historyFrom?: string;
	historyDone?: boolean;
}

/**
 * Next older range [start, end[ of daily readings to ask, `size` days (a year) at most, walking back
 * from the oldest day asked or stored to DAILY_HISTORY_DAYS; null once done, without any reading,
 * or when the window is reached.
 */
export function dailyHistoryWindow(meter: DailyHistory, today: string, size = WINDOW_DAYS): [string, string] | null {
	const first = meter.readings[0]?.[0];
	if (meter.historyDone || !first) return null;
	const from = meter.historyFrom && meter.historyFrom < first ? meter.historyFrom : first;
	const oldest = addDays(today, -DAILY_HISTORY_DAYS);
	if (from <= oldest) return null;
	const start = addDays(from, -size);
	return [start < oldest ? oldest : start, from];
}

/** Shortest range the daily walk back halves down to when Conso API refuses one (a contract started inside it). */
export const HISTORY_MIN_DAYS = 28;

/** History fields after a chunk [start, end[ of the walk back: done for good when it brought no reading. */
export function dailyHistoryStep(start: string, end: string, got: readonly Reading[]): { historyFrom: string; historyDone?: true } {
	return got.some(([d]) => d >= start && d < end) ? { historyFrom: start } : { historyFrom: start, historyDone: true };
}

/** History fields read back from storage. */
function sanitizeHistory(r: Record<string, unknown>): { historyFrom?: string; historyDone?: true } {
	return { ...(isIsoDay(r.historyFrom) ? { historyFrom: r.historyFrom } : {}), ...(r.historyDone === true ? { historyDone: true as const } : {}) };
}

const PRM = /^\d{14}$/;

export function isIsoDay(s: unknown): s is string {
	if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
	const t = Date.parse(`${s}T12:00:00Z`);
	return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}

/** ISO day `days` after `iso` (negative: before). */
export function addDays(iso: string, days: number): string {
	const d = new Date(`${iso}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().slice(0, 10);
}

const daysInMonth = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();

/** Same day a year before (null for a 29 February). */
export function yearBeforeDay(day: string): string | null {
	return day.slice(5) === '02-29' ? null : `${Number(day.slice(0, 4)) - 1}${day.slice(4)}`;
}

/** The last Sunday of October: the night the clocks go back an hour (local 2 h–3 h twice). */
export function isAutumnClockChange(day: string): boolean {
	return day.slice(5, 7) === '10' && Number(day.slice(8, 10)) >= 25 && new Date(`${day}T12:00:00Z`).getUTCDay() === 0;
}

/** Days from `a` to `b` (b − a). */
export function daysBetween(a: string, b: string): number {
	return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
}

function decodeBase64Url(s: string): string {
	const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
	const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
	return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

/** Meters (PRM, 14 digits) a Conso API token opens; empty when it is not one. */
export function prmsOfToken(token: string): string[] {
	const parts = token.trim().split('.');
	if (parts.length !== 3 || parts.some((p) => !/^[A-Za-z0-9_-]+$/.test(p))) return [];
	try {
		const payload: unknown = JSON.parse(decodeBase64Url(parts[1]!));
		const sub = payload && typeof payload === 'object' ? (payload as { sub?: unknown }).sub : undefined;
		const list = Array.isArray(sub) ? sub : typeof sub === 'string' ? [sub] : [];
		return list.filter((p): p is string => typeof p === 'string' && PRM.test(p));
	} catch {
		return [];
	}
}

/** Readings of a `consommation_quotidienne` answer (points in Wh; days without value skipped). */
export function parseDaily(body: unknown): Reading[] {
	if (!body || typeof body !== 'object') return [];
	const out: Reading[] = [];
	const push = (day: unknown, value: unknown) => {
		const d = typeof day === 'string' ? day.slice(0, 10) : '';
		const wh = typeof value === 'string' && value.trim() !== '' ? Number(value) : typeof value === 'number' ? value : NaN;
		if (isIsoDay(d) && Number.isFinite(wh) && wh >= 0) out.push([d, Math.round(wh)]);
	};
	const { grandeur, interval_reading } = body as { grandeur?: unknown; interval_reading?: unknown };
	if (Array.isArray(grandeur)) {
		const energy = grandeur.find((g) => g && typeof g === 'object' && (g as { unite?: unknown }).unite === 'Wh') ?? grandeur[0];
		const points = energy && typeof energy === 'object' ? (energy as { points?: unknown }).points : undefined;
		if (Array.isArray(points)) for (const p of points) if (p && typeof p === 'object') push((p as { d?: unknown }).d, (p as { v?: unknown }).v);
	} else if (Array.isArray(interval_reading)) {
		for (const p of interval_reading) if (p && typeof p === 'object') push((p as { date?: unknown }).date, (p as { value?: unknown }).value);
	}
	return mergeReadings([], out);
}

/** Readings of both lists by day (the newer list wins), oldest first. */
export function mergeReadings(old: readonly Reading[], fresh: readonly Reading[]): Reading[] {
	const by = new Map<string, number>(old);
	for (const [d, wh] of fresh) by.set(d, wh);
	return [...by].sort((a, b) => a[0].localeCompare(b[0]));
}

/** Calls covering [start, end[ (end exclusive), at most WINDOW_DAYS each. */
export function fetchWindows(start: string, end: string, size = WINDOW_DAYS): [string, string][] {
	const out: [string, string][] = [];
	for (let from = start; from < end; from = addDays(from, size)) {
		const to = addDays(from, size);
		out.push([from, to < end ? to : end]);
	}
	return out;
}

/** First day to ask for: the day after the last reading, else FIRST_SYNC_DAYS back. */
export function syncStart(readings: readonly Reading[], today: string): string {
	const last = readings.at(-1)?.[0];
	return last ? addDays(last, 1) : addDays(today, -FIRST_SYNC_DAYS);
}

/** Stored value checked field by field (null when unusable). */
export function sanitizeLinky(raw: unknown): LinkyData | null {
	if (!raw || typeof raw !== 'object') return null;
	const r = raw as Record<string, unknown>;
	const readings = Array.isArray(r.readings)
		? r.readings.filter((x): x is Reading => Array.isArray(x) && isIsoDay(x[0]) && typeof x[1] === 'number' && Number.isFinite(x[1]) && x[1] >= 0)
		: [];
	const t = r.tariff as Partial<Tariff> | undefined;
	const tariff =
		t && typeof t.kwh === 'number' && t.kwh > 0 && t.kwh < 2 && typeof t.monthly === 'number' && t.monthly >= 0 && t.monthly < 200
			? { kwh: t.kwh, monthly: t.monthly, label: typeof t.label === 'string' ? t.label.slice(0, 80) : 'Saisi' }
			: undefined;
	return {
		prm: typeof r.prm === 'string' && PRM.test(r.prm) ? r.prm : '',
		readings: mergeReadings([], readings),
		...(isIsoDay(r.syncedOn) ? { syncedOn: r.syncedOn } : {}),
		...(typeof r.triedAt === 'number' && Number.isFinite(r.triedAt) ? { triedAt: r.triedAt } : {}),
		...(tariff ? { tariff } : {}),
		...(Array.isArray(r.excluded) ? { excluded: r.excluded.filter((x): x is string => typeof x === 'string').slice(-50) } : {}),
		...(Array.isArray(r.included) ? { included: r.included.filter((x): x is string => typeof x === 'string').slice(-50) } : {}),
		...(Array.isArray(r.gasStreams) ? { gasStreams: r.gasStreams.filter((x): x is string => typeof x === 'string').slice(-50) } : {}),
		...(Array.isArray(r.invoices) ? { invoices: r.invoices.filter(isStoredInvoice).slice(-120) } : {}),
		...(r.billing === 'monthly' || r.billing === 'yearly' ? { billing: r.billing } : {}),
		...(isStoredContract(r.contract) ? { contract: r.contract } : {}),
		...(r.gas && typeof r.gas === 'object' ? { gas: sanitizeGas(r.gas as Record<string, unknown>) } : {}),
		...(r.home && typeof r.home === 'object' ? { home: sanitizeHome(r.home) } : {}),
		...(typeof r.gasPrice === 'number' && r.gasPrice > 0 && r.gasPrice < 1 ? { gasPrice: r.gasPrice } : {}),
		...sanitizeRegulMonths(r.regulMonths),
		...(r.tempStyle === 'over' ? { tempStyle: 'over' as const } : {}),
		...sanitizeHistory(r)
	};
}

/** Settlement months kept when each is a whole month number; nothing when none is. */
function sanitizeRegulMonths(raw: unknown): { regulMonths?: { gas?: number; elec?: number } } {
	if (!raw || typeof raw !== 'object') return {};
	const r = raw as Record<string, unknown>;
	const ok = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 12;
	const out = { ...(ok(r.gas) ? { gas: r.gas } : {}), ...(ok(r.elec) ? { elec: r.elec } : {}) };
	return Object.keys(out).length ? { regulMonths: out } : {};
}

function isStoredInvoice(x: unknown): x is StoredInvoice {
	if (!x || typeof x !== 'object') return false;
	const i = x as Record<string, unknown>;
	const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
	return (
		typeof i.supplier === 'string' &&
		typeof i.number === 'string' &&
		isIsoDay(i.date) &&
		isIsoDay(i.from) &&
		isIsoDay(i.to) &&
		finite(i.total) &&
		finite(i.kwh) &&
		finite(i.kwhPrice) &&
		finite(i.monthly) &&
		(i.debitDate === undefined || isIsoDay(i.debitDate)) &&
		(i.nextInvoice === undefined || isIsoDay(i.nextInvoice)) &&
		(i.energy === undefined || i.energy === 'gas') &&
		(i.months === undefined || (Array.isArray(i.months) && i.months.every((m) => isMonthRow(m, 'kwh') && finite((m as BilledMonth).days)))) &&
		(i.schedule === undefined || (Array.isArray(i.schedule) && i.schedule.every((m) => isMonthRow(m, 'amount'))))
	);
}

function isMonthRow(x: unknown, field: 'kwh' | 'amount'): boolean {
	const r = x as Record<string, unknown> | null;
	return !!r && typeof r.month === 'string' && /^\d{4}-\d{2}$/.test(r.month) && typeof r[field] === 'number' && Number.isFinite(r[field]);
}

/** A gas invoice. */
export const isGasInvoice = (i: StoredInvoice): boolean => i.energy === 'gas';

/** Stored load curve checked day by day (empty when unusable). */
export function sanitizeCurve(raw: unknown): LoadCurve {
	if (!raw || typeof raw !== 'object') return { days: {} };
	const c = raw as Record<string, unknown>;
	const days: Record<string, number[]> = {};
	if (c.days && typeof c.days === 'object')
		for (const [d, v] of Object.entries(c.days as Record<string, unknown>))
			if (isIsoDay(d) && Array.isArray(v) && v.length === 48 && v.every((x) => typeof x === 'number' && Number.isFinite(x))) days[d] = v as number[];
	const hc = c.offPeak;
	return {
		...(typeof c.prm === 'string' && /^\d{14}$/.test(c.prm) ? { prm: c.prm } : {}),
		days,
		...(isIsoDay(c.syncedOn) ? { syncedOn: c.syncedOn } : {}),
		...(typeof c.triedAt === 'number' && Number.isFinite(c.triedAt) ? { triedAt: c.triedAt } : {}),
		...(Array.isArray(hc) && hc.length === 2 && hc.every((x) => Number.isInteger(x) && x >= 0 && x <= 48) ? { offPeak: [hc[0], hc[1]] as [number, number] } : {}),
		...(isIsoDay(c.historyFrom) ? { historyFrom: c.historyFrom } : {}),
		...(c.historyDone === true ? { historyDone: true } : {}),
		...(Number.isInteger(c.historyMisses) && (c.historyMisses as number) > 0 ? { historyMisses: c.historyMisses as number } : {})
	};
}

function sanitizeGas(g: Record<string, unknown>): GasMeter {
	const readings = Array.isArray(g.readings)
		? g.readings.filter((x): x is Reading => Array.isArray(x) && isIsoDay(x[0]) && typeof x[1] === 'number' && Number.isFinite(x[1]) && x[1] >= 0)
		: [];
	return {
		...(typeof g.pce === 'string' && /^\w{6,20}$/.test(g.pce) ? { pce: g.pce } : {}),
		readings: mergeReadings([], readings),
		...(isIsoDay(g.syncedOn) ? { syncedOn: g.syncedOn } : {}),
		...(typeof g.triedAt === 'number' && Number.isFinite(g.triedAt) ? { triedAt: g.triedAt } : {}),
		...sanitizeHistory(g)
	};
}

function isStoredContract(x: unknown): x is StoredContract {
	if (!x || typeof x !== 'object') return false;
	const c = x as Record<string, unknown>;
	const price = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
	const kwh = c.kwh as Record<string, unknown> | undefined;
	return (
		typeof c.supplier === 'string' &&
		typeof c.number === 'string' &&
		isIsoDay(c.since) &&
		price(c.monthlyHT) &&
		price(c.monthlyTTC) &&
		!!kwh &&
		typeof kwh === 'object' &&
		Object.values(kwh).every((v) => !!v && typeof v === 'object' && price((v as { ht?: unknown }).ht) && price((v as { ttc?: unknown }).ttc))
	);
}

/** Invoices with `fresh` added (same number replaced), oldest first. */
export function mergeInvoices(list: readonly StoredInvoice[], fresh: readonly StoredInvoice[]): StoredInvoice[] {
	const by = new Map(list.map((i) => [i.number, i]));
	for (const i of fresh) by.set(i.number, i);
	return [...by.values()].sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
}

/** A debit (positive) or a refund (negative) of the electricity supplier. */
export interface EnergyDebit {
	date: string;
	amount: number;
	/** Bank account of the operation. */
	account?: string;
	/** Operation key (txKey). */
	key?: string;
	/** Operation label, where a supplier prints the invoice number. */
	label?: string;
	/** Debit stream (streamKey): one contract of one supplier. */
	stream?: string;
}

/** Letter prefix of the last reference in a label (« PRLV SEPA X EAL260000123 » → EAL, digits split by a space joined); '' when none. */
export function referencePrefix(label: string): string {
	const all = [...label.toUpperCase().replace(/(\d)\s+(?=\d)/g, '$1').matchAll(/\b([A-Z]{2,5})\d{6,}\b/g)];
	return all.at(-1)?.[1] ?? '';
}

/** First word of a supplier name, lower-cased without accents (« Alterna énergie » → alterna); '' for an unknown one. */
export function supplierWord(supplier: string): string {
	if (!supplier || supplier === 'Fournisseur') return '';
	return supplier.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/\s+/)[0] ?? '';
}

/** Words of supplier names usable to recognise their merchants (three letters at least, deduplicated). */
export function supplierWords(suppliers: readonly string[]): Set<string> {
	return new Set(suppliers.map(supplierWord).filter((w) => w.length >= 3));
}

/** The supplier word found in a merchant (one of their first words is a word of it), else null. */
export function supplierWordIn(merchant: string, suppliers: readonly string[] | Set<string>): string | null {
	const words = suppliers instanceof Set ? suppliers : supplierWords(suppliers);
	if (!words.size) return null;
	return (
		merchant
			.normalize('NFD')
			.replace(/[\u0300-\u036f]/g, '')
			.toLowerCase()
			.split(/[^a-z0-9]+/)
			.find((w) => words.has(w)) ?? null
	);
}

/** A merchant of one of these suppliers. */
export function isSupplierMerchant(merchant: string, suppliers: readonly string[] | Set<string>): boolean {
	return supplierWordIn(merchant, suppliers) !== null;
}

/**
 * Merchant a debit stream is keyed by: the supplier's name (upper case) for every label variant of
 * an invoiced supplier (« X ENERGIE », « X ENERGIE BNK1 », « X ENERGIE PRELEVEMENT … »), so one
 * contract stays one stream across the years; the merchant key otherwise.
 */
export function streamMerchant(merchant: string, words: ReadonlySet<string>): string {
	return streamOf(merchant, words).merchant;
}

/** streamMerchant plus the supplier word found (null for another merchant), in one pass. */
export function streamOf(merchant: string, words: ReadonlySet<string>): { merchant: string; word: string | null } {
	const word = supplierWordIn(merchant, words as Set<string>);
	return { merchant: word ? word.toUpperCase() : merchant, word };
}

/**
 * A supplier debit filed outside Énergie that still is energy: a direct debit (not a card payment
 * at, say, a fuel station of the same brand), filed under Énergie or Logement, whose bank
 * sub-category speaks of energy or whose reference has the prefix of an imported invoice.
 */
export function isFiledEnergyDebit(tx: { remittance_information: string[]; bank_subcategory?: string }, category: string, invoicePrefixes: ReadonlySet<string>): boolean {
	const label = tx.remittance_information.join(' ').toUpperCase();
	if (!/\bPRLV\b|PRELEVEMENT|PRÉLÈVEMENT/.test(label) || (category !== 'energie' && category !== 'logement')) return false;
	return /[ée]nerg|[ée]lectri|\bgaz\b/i.test(tx.bank_subcategory ?? '') || invoicePrefixes.has(referencePrefix(label));
}

/** Key of a debit stream: the merchant, plus the reference prefix when there is one. */
export const streamKey = (merchant: string, prefix: string): string => (prefix ? `${merchant}|${prefix}` : merchant);

/** Billed debits of the invoiced stream that must fall within another stream's span to call it a parallel contract. */
const PARALLEL_DEBITS = 3;

/**
 * Streams set aside unless chosen by hand: another referenced stream of a merchant whose invoices
 * are imported (invoice prefix, supplier name in the merchant) and whose invoice debits keep coming
 * while it runs — at least three within its span, like a gas instalment beside monthly electricity
 * invoices. Streams without a reference, or beside a yearly invoice, stay counted.
 */
export function defaultExcludedStreams(
	debits: readonly { merchant: string; prefix: string; date: string }[],
	invoices: readonly { number: string; supplier: string }[]
): Set<string> {
	const billed = invoices.map((i) => ({ prefix: referencePrefix(i.number), supplier: i.supplier })).filter((b) => b.prefix);
	const isBilled = (d: { merchant: string; prefix: string }) => billed.some((b) => b.prefix === d.prefix && (!supplierWord(b.supplier) || isSupplierMerchant(d.merchant, [b.supplier])));
	const spans = new Map<string, { merchant: string; first: string; last: string }>();
	for (const d of debits) {
		if (!d.prefix || isBilled(d)) continue;
		const key = streamKey(d.merchant, d.prefix);
		const s = spans.get(key);
		spans.set(key, { merchant: d.merchant, first: s && s.first < d.date ? s.first : d.date, last: s && s.last > d.date ? s.last : d.date });
	}
	const out = new Set<string>();
	for (const [key, s] of spans) {
		const parallel = debits.filter((d) => d.merchant === s.merchant && isBilled(d) && d.date >= s.first && d.date <= s.last).length;
		if (parallel >= PARALLEL_DEBITS) out.add(key);
	}
	return out;
}

export interface EnergyMonth {
	month: string;
	kwh: number;
	/** Days with a reading. */
	days: number;
	/** Every day of the month has a reading. */
	complete: boolean;
	paid: number;
	/** Part of `paid` made of one-off amounts (adjustments, refunds). */
	oneOff: number;
	/** kWh taken from an invoice (no meter reading that month). */
	billed?: boolean;
}

/** Month a debit counts for, and whether it is a one-off or a regular debit moved back a month. */
export interface BillingSlot {
	month: string;
	oneOff: boolean;
	/** A regular debit that slipped into the first days of the next month. */
	moved: boolean;
}

/** Last day of a month a late regular debit may slip to. */
const SLIP_DAY = 5;
/** Day from which a stream's debits count as falling late in the month. */
const LATE_DAY = 20;

/**
 * One regular debit per month and per stream: a regular (non one-off, positive) debit dated on the
 * first days of a month counts for the previous month when that one has no regular debit of the
 * stream and either the current month holds another regular one after it, or the stream debits late
 * in the month (the next regular debit on the 20th or after; for the latest one, the median day).
 * One-offs (adjustments, refunds) stay in their own month; `oneOffs` tells them.
 */
export function billingMonths(debits: readonly EnergyDebit[], oneOffs: ReadonlySet<EnergyDebit>): Map<EnergyDebit, BillingSlot> {
	const out = new Map<EnergyDebit, BillingSlot>();
	const sorted = [...debits].sort((a, b) => a.date.localeCompare(b.date));
	const streams = new Map<string, EnergyDebit[]>();
	for (const d of sorted) if (d.amount > 0 && !oneOffs.has(d)) streams.set(d.stream ?? '', [...(streams.get(d.stream ?? '') ?? []), d]);
	const day = (d: EnergyDebit) => Number(d.date.slice(8, 10));
	for (const regular of streams.values()) {
		const days = regular.map(day).sort((a, b) => a - b);
		const median = days[Math.floor(days.length / 2)] ?? 0;
		const filled = new Set<string>();
		regular.forEach((d, i) => {
			const month = d.date.slice(0, 7);
			const prev = addMonths(`${month}-01`, -1).slice(0, 7);
			const next = regular[i + 1];
			const another = !!next && next.date.slice(0, 7) === month;
			const late = next ? day(next) >= LATE_DAY : median >= LATE_DAY;
			const moved = day(d) <= SLIP_DAY && !filled.has(prev) && (another || late);
			const billed = moved ? prev : month;
			filled.add(billed);
			out.set(d, { month: billed, oneOff: false, moved });
		});
	}
	for (const d of sorted) if (!out.has(d)) out.set(d, { month: d.date.slice(0, 7), oneOff: true, moved: false });
	return out;
}

/**
 * One-off debits of an energy: with a fixed instalment, gasOneOffs; billed on actual use, the
 * refunds only. `instalment` is the billing mode when known; else an instalment found at any point
 * of the history counts, so a past level change does not hide its adjustments.
 */
export function energyOneOffs(debits: readonly EnergyDebit[], instalment?: boolean): Set<EnergyDebit> {
	const sorted = [...debits].sort((a, b) => a.date.localeCompare(b.date));
	const fixed = instalment ?? sorted.some((d) => detectInstalment(sorted, addMonths(d.date, 1)) !== null);
	return fixed ? gasOneOffs(sorted) : new Set(sorted.filter((d) => d.amount < 0));
}

/** Month a debit counts for: its billing slot when given, else its own month. */
export const monthOfDebit = (d: EnergyDebit, billing?: ReadonlyMap<EnergyDebit, BillingSlot>) => billing?.get(d)?.month ?? d.date.slice(0, 7);

/**
 * Months from the first reading or debit to the last, with kWh and the amount paid (debits in their
 * billing month when `billing` is given). Months of `billed` without any reading take the invoice kWh.
 */
export function energyMonths(readings: readonly Reading[], debits: readonly EnergyDebit[], billing?: ReadonlyMap<EnergyDebit, BillingSlot>, billed: readonly BilledMonth[] = []): EnergyMonth[] {
	const by = new Map<string, EnergyMonth>();
	const at = (month: string) => {
		let m = by.get(month);
		if (!m) by.set(month, (m = { month, kwh: 0, days: 0, complete: false, paid: 0, oneOff: 0 }));
		return m;
	};
	for (const [d, wh] of readings) {
		const m = at(d.slice(0, 7));
		m.kwh += wh / 1000;
		m.days++;
	}
	for (const b of billed) {
		if (by.get(b.month)?.days) continue;
		Object.assign(at(b.month), { kwh: b.kwh, days: b.days, billed: true });
	}
	const first = [readings[0]?.[0].slice(0, 7), billed[0]?.month].filter((m): m is string => !!m).sort()[0];
	for (const d of debits) {
		const month = monthOfDebit(d, billing);
		if (first && month < first) continue;
		const m = at(month);
		m.paid += d.amount;
		if (billing?.get(d)?.oneOff) m.oneOff += d.amount;
	}
	const out = [...by.values()].sort((a, b) => a.month.localeCompare(b.month));
	for (const m of out) {
		m.complete = m.days >= daysInMonth(m.month);
		m.paid = Math.round(m.paid * 100) / 100;
		m.oneOff = Math.round(m.oneOff * 100) / 100;
	}
	return out;
}

/** Sum of months: kWh, paid, and price per kWh over the complete months that have debits. */
export function periodTotals(months: readonly EnergyMonth[]): { kwh: number; paid: number; perKwh: number | null; days: number } {
	const kwh = months.reduce((s, m) => s + m.kwh, 0);
	const paid = months.reduce((s, m) => s + m.paid, 0);
	const priced = months.filter((m) => m.complete && m.paid > 0);
	const pk = priced.reduce((s, m) => s + m.kwh, 0);
	const pp = priced.reduce((s, m) => s + m.paid, 0);
	return { kwh, paid, perKwh: pk > 0 && pp > 0 ? pp / pk : null, days: months.reduce((s, m) => s + m.days, 0) };
}

/**
 * Read days of [from, to] paired with the same dates a year before (29 February left out): kWh of
 * both over the days read both years, those days, and the days read in [from, to].
 */
export function sameDaysYearBefore(readings: readonly Reading[], from: string, to: string): { now: number; before: number; days: number; read: number } {
	const wh = new Map(readings);
	let now = 0;
	let before = 0;
	let days = 0;
	let read = 0;
	for (const [d, v] of readings) {
		if (d < from || d > to) continue;
		read++;
		const year = yearBeforeDay(d);
		const back = year === null ? undefined : wh.get(year);
		if (back === undefined) continue;
		now += v / 1000;
		before += back / 1000;
		days++;
	}
	return { now, before, days, read };
}

/**
 * Fixed monthly instalment: the amount paid in at least four of the last six months that have
 * debits, within one euro (a yearly adjustment month does not break it); null when payments follow
 * the consumption.
 */
export function detectInstalment(debits: readonly EnergyDebit[], today: string): number | null {
	const current = today.slice(0, 7);
	const by = new Map<string, number>();
	for (const d of debits) if (d.amount > 0 && d.date.slice(0, 7) < current) by.set(d.date.slice(0, 7), (by.get(d.date.slice(0, 7)) ?? 0) + d.amount);
	const recent = [...by].sort((a, b) => a[0].localeCompare(b[0])).slice(-6).map(([, v]) => v);
	if (recent.length < 4) return null;
	let best: number | null = null;
	let bestCount = 0;
	for (const v of recent) {
		const count = recent.filter((x) => Math.abs(x - v) <= 1).length;
		if (count > bestCount) {
			best = v;
			bestCount = count;
		}
	}
	return bestCount >= 4 ? Math.round(best! * 100) / 100 : null;
}

export interface Adjustment {
	/** kWh over a year, from the last 365 days of readings (scaled up when fewer). */
	kwhYear: number;
	/** Days of readings it comes from. */
	basedOnDays: number;
	/** The contract year it settles (contractYearAdjustment), absent for the last 365 days. */
	year?: { from: string; to: string; readDays: number; estimatedDays: number; paid: number; debits: number; remaining: number };
	/** Year cost at the tariff: kWh × price + 12 subscriptions. */
	costYear: number;
	instalment: number | null;
	/** Share of the year cost the instalments pay (null without instalment). */
	coverage: number | null;
	/** Expected adjustment: positive to pay, negative refunded (null without instalment). */
	gap: number | null;
}

/** Yearly bill estimate and, with a fixed instalment, the expected adjustment; null with under 60 days of readings. */
export function yearlyAdjustment(readings: readonly Reading[], tariff: Tariff, instalment: number | null): Adjustment | null {
	const last = readings.at(-1)?.[0];
	if (!last) return null;
	const from = addDays(last, -364);
	const recent = readings.filter(([d]) => d >= from);
	if (recent.length < 60) return null;
	const kwhYear = (recent.reduce((s, [, wh]) => s + wh, 0) / 1000) * (365 / recent.length);
	const costYear = kwhYear * tariff.kwh + 12 * tariff.monthly;
	const paidYear = instalment === null ? null : instalment * 12;
	return {
		kwhYear,
		basedOnDays: recent.length,
		costYear,
		instalment,
		coverage: paidYear === null ? null : paidYear / costYear,
		gap: paidYear === null ? null : costYear - paidYear
	};
}

/**
 * Settlement of the current contract year [from, from + 12 months[: its read kWh, the days still to
 * come at the same days a year before (else at the mean day of the last 365), at the tariff with 12
 * subscriptions, against the instalments paid since the last settlement (`paid`: their amounts, from
 * `paidFrom`, `from` or the last one-off debit after it) and the ones still due before the year's
 * end. The year holds one instalment a month on the debits' usual day; each counts in its billing
 * month (`monthOf`). Null without an instalment, without readings from `from`, with under 60 days
 * read in the last 365, or when a past month since `paidFrom` has no debit (it cannot be told paid).
 */
export function contractYearAdjustment<T extends { date: string; amount: number }>(
	readings: readonly Reading[],
	tariff: Tariff,
	instalment: number | null,
	from: string,
	paid: readonly T[],
	today: string,
	paidFrom = from,
	monthOf: (d: T) => string = (d) => d.date.slice(0, 7)
): Adjustment | null {
	const last = readings.at(-1)?.[0];
	if (instalment === null || !last || !readings.length || readings[0]![0] > from || last < from) return null;
	const to = addDays(addMonths(from, 12), -1);
	const wh = new Map(readings);
	const recent = readings.filter(([d]) => d > addDays(last, -365));
	if (recent.length < 60) return null;
	const flat = recent.reduce((s, [, v]) => s + v, 0) / recent.length;
	let total = 0;
	let readDays = 0;
	let measured = 0;
	let estimatedDays = 0;
	for (let d = from; d <= to; d = addDays(d, 1)) {
		const own = d <= last ? wh.get(d) : undefined;
		if (own !== undefined) {
			total += own;
			readDays++;
			continue;
		}
		const year = yearBeforeDay(d);
		const back = year === null ? undefined : wh.get(year);
		total += back ?? flat;
		if (back !== undefined) measured++;
		estimatedDays++;
	}
	const kwhYear = total / 1000;
	const costYear = kwhYear * tariff.kwh + 12 * tariff.monthly;
	const inYear = paid.filter((p) => p.date >= paidFrom && p.date >= from && p.date <= today && p.amount > 0);
	const sum = Math.round(inYear.reduce((s, p) => s + p.amount, 0) * 100) / 100;
	const day = Number((inYear.at(-1) ?? paid.filter((p) => p.amount > 0).at(-1))?.date.slice(8, 10) ?? from.slice(8, 10));
	const slots = Array.from({ length: 13 }, (_, k) => {
		const month = addMonths(`${from.slice(0, 7)}-01`, k).slice(0, 7);
		return { month, date: `${month}-${String(Math.min(day, daysInMonth(month))).padStart(2, '0')}` };
	}).filter((s) => s.date >= from && s.date <= to);
	const paidMonths = new Set(inYear.map(monthOf));
	const current = today.slice(0, 7);
	if (slots.some((s) => s.month < current && s.date > paidFrom && !paidMonths.has(s.month))) return null;
	const remaining = slots.filter((s) => s.month > current || (s.month === current && !paidMonths.has(s.month))).length;
	const paidYear = sum + remaining * instalment;
	return {
		kwhYear,
		basedOnDays: readDays + measured,
		costYear,
		instalment,
		coverage: paidYear / costYear,
		gap: costYear - paidYear,
		year: { from, to, readDays, estimatedDays, paid: sum, debits: inYear.length, remaining }
	};
}

/** Instalment that would cover the year cost, rounded up to the euro. */
export function fairInstalment(a: Adjustment): number {
	return Math.ceil(a.costYear / 12);
}

/** Day with the most consumption between `from` and `to` included. */
export function peakDay(readings: readonly Reading[], from: string, to: string): Reading | null {
	let best: Reading | null = null;
	for (const r of readings) if (r[0] >= from && r[0] <= to && (!best || r[1] > best[1])) best = r;
	return best;
}

/** Billing chosen by hand, else yearly when a fixed instalment shows in the debits, monthly otherwise. */
export function billingMode(data: Pick<LinkyData, 'billing'>, debits: readonly EnergyDebit[], today: string): Billing {
	if (data.billing) return data.billing;
	return detectInstalment(debits, today) === null ? 'monthly' : 'yearly';
}

/** Linky kWh of [from, to[ (meter index days) and the number of days with a reading. */
export function linkyKwh(readings: readonly Reading[], from: string, to: string): { kwh: number; days: number } {
	let wh = 0;
	let days = 0;
	for (const [d, v] of readings)
		if (d >= from && d < to) {
			wh += v;
			days++;
		}
	return { kwh: wh / 1000, days };
}

export interface NextInvoice {
	/** First day not billed yet (the day after the last billed one). */
	from: string;
	/** Last day counted: the last reading, or the expected end of the period when the readings go past it. */
	through: string;
	/** Expected last day of the period (same number of months as the last invoice). */
	periodEnd: string;
	days: number;
	kwh: number;
	/** Amount so far at the invoice tariff, subscription prorated. */
	amount: number;
	/** The period is over: that invoice should already be out (import it). */
	issued: boolean;
	/** Date printed on the last invoice, when there is one. */
	due?: string;
}

/** ISO day `months` calendar months after `iso` (day of month kept, clamped to the month's end). */
export function addMonths(iso: string, months: number): string {
	const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
	const target = new Date(Date.UTC(y, m - 1 + months, 1));
	const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
	target.setUTCDate(Math.min(d, last));
	return target.toISOString().slice(0, 10);
}

/**
 * What the next invoice holds: Linky readings from the day after the last billed one, at its tariff,
 * up to the expected end of that period (the last invoice's length in calendar months, a month for
 * monthly billing); once the readings pass that end the invoice is due and the amount stops there.
 */
export function nextInvoiceEstimate(readings: readonly Reading[], last: StoredInvoice | undefined): NextInvoice | null {
	const lastReading = readings.at(-1)?.[0];
	if (!last || !lastReading) return null;
	const from = addDays(last.to, 1);
	const periodEnd = addMonths(last.to, Math.max(1, Math.round((daysBetween(last.from, last.to) + 1) / 30.44)));
	const issued = lastReading > periodEnd;
	const through = issued ? periodEnd : lastReading;
	if (through < from) return null;
	const { kwh, days } = linkyKwh(readings, from, addDays(through, 1));
	if (!days) return null;
	return {
		from,
		through,
		periodEnd,
		days,
		kwh,
		amount: Math.round((kwh * last.kwhPrice + (last.monthly * 12 * days) / 365) * 100) / 100,
		issued,
		...(last.nextInvoice ? { due: last.nextInvoice } : {})
	};
}

/** The next gas settlement once two thirds of its year are read (before, last year's weather weighs too much). */
export function readGasSettlement(inv: StoredInvoice | undefined, readings: readonly Reading[], tariff: Tariff | null): Settlement | null {
	const s = inv && tariff ? gasSettlement(inv, readings, tariff) : null;
	return s && s.readDays * 3 >= (s.readDays + s.estimatedDays) * 2 ? s : null;
}

/** Billed gas months of the invoices, a newer invoice replacing an older one's month. */
export function billedGasMonths(invoices: readonly StoredInvoice[]): BilledMonth[] {
	const by = new Map<string, BilledMonth>();
	for (const inv of [...invoices].filter(isGasInvoice).sort((a, b) => a.date.localeCompare(b.date))) for (const m of inv.months ?? []) by.set(m.month, m);
	return [...by.values()].sort((a, b) => a.month.localeCompare(b.month));
}

/** Gas price of an invoice as a tariff. */
export const invoiceTariff = (inv: StoredInvoice, label: string): Tariff => ({ kwh: inv.kwhPrice, monthly: inv.monthly, label });

export interface Settlement {
	/** Day the next invoice is expected. */
	due: string;
	/** Days billed: from the day after the last invoice to its anniversary. */
	from: string;
	to: string;
	kwh: number;
	/** Days with a meter reading; the others come from a year before. */
	readDays: number;
	estimatedDays: number;
	cost: number;
	/** Instalments of the plan printed on the last invoice. */
	planned: number;
	/** Cost minus the plan: positive to pay, negative to get back. */
	balance: number;
}

/**
 * Next yearly settlement of a gas contract: the year after the last invoice priced at `tariff`
 * (consumption from the daily readings, missing days from the same day a year before, else from the
 * last invoice's billed month per day) against the plan printed on that invoice. Null without a plan
 * or when more than a month cannot be estimated.
 */
export function gasSettlement(inv: StoredInvoice, readings: readonly Reading[], tariff: Tariff): Settlement | null {
	if (!inv.schedule?.length) return null;
	const from = addDays(inv.to, 1);
	const to = addMonths(inv.to, 12);
	const byDay = new Map(readings);
	const perDay = new Map((inv.months ?? []).map((m) => [m.month, m.kwh / m.days]));
	let kwh = 0;
	let readDays = 0;
	let missing = 0;
	const days = daysBetween(from, to) + 1;
	for (let i = 0; i < days; i++) {
		const d = addDays(from, i);
		const wh = byDay.get(d);
		if (wh !== undefined) {
			kwh += wh / 1000;
			readDays++;
			continue;
		}
		const before = addMonths(d, -12);
		const back = byDay.get(before);
		const billed = perDay.get(before.slice(0, 7));
		if (back !== undefined) kwh += back / 1000;
		else if (billed !== undefined) kwh += billed;
		else missing++;
	}
	if (missing > 31) return null;
	kwh *= days / (days - missing);
	const cost = kwh * tariff.kwh + (tariff.monthly * 12 * days) / 365;
	const planned = inv.schedule.reduce((s, p) => s + p.amount, 0);
	const r2 = (n: number) => Math.round(n * 100) / 100;
	return { due: inv.nextInvoice ?? addDays(to, 3), from, to, kwh, readDays, estimatedDays: days - readDays, cost: r2(cost), planned: r2(planned), balance: r2(cost - planned) };
}

export type LedgerStatus = 'ok' | 'amount' | 'no-invoice' | 'missing-debit' | 'pending';

export interface LedgerRow {
	/** Debit date, else the expected one. */
	date: string;
	status: LedgerStatus;
	debit?: EnergyDebit;
	invoice?: StoredInvoice;
}

/** Days a debit may come before or after the date printed on its invoice. */
const DEBIT_EARLY_DAYS = 7;
const DEBIT_LATE_DAYS = 12;
/** Share of the invoice a different debit may be off by and still be its debit. */
const AMOUNT_SLACK = 0.3;

/**
 * Each invoice tied to its debit: the same amount within the window around its debit date (or the
 * 40 days after the invoice) is a match — a debit whose label carries the invoice number is tied
 * first, whatever its date — (exact amounts settled first, so a near one never takes
 * another invoice's debit), a debit of the same sign within 30 % an amount difference, none a missing
 * debit once the window is past (pending before); debits left over have no imported invoice.
 * Newest first.
 */
export function debitLedger(debits: readonly EnergyDebit[], invoices: readonly StoredInvoice[], today: string): LedgerRow[] {
	const free = debits.map((d) => ({ d, used: false }));
	const windowOf = (inv: StoredInvoice) =>
		inv.debitDate ? [addDays(inv.debitDate, -DEBIT_EARLY_DAYS), addDays(inv.debitDate, DEBIT_LATE_DAYS)] : [inv.date, addDays(inv.date, 40)];
	const candidates = (inv: StoredInvoice) => {
		const [lo, hi] = windowOf(inv);
		return free.filter((f) => !f.used && Math.sign(f.d.amount) === Math.sign(inv.total) && f.d.date >= lo! && f.d.date <= hi!);
	};
	const matched = new Map<StoredInvoice, { f: (typeof free)[number]; exact: boolean }>();
	const carries = (label: string | undefined, number: string) => {
		if (!label) return false;
		const n = number.toUpperCase().replace(/\s+/g, '');
		const tokens = label.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
		return /[A-Z]/.test(n) && n.length >= 6 && tokens.some((t, k) => t === n || t + (tokens[k + 1] ?? '') === n);
	};
	for (const inv of invoices) {
		const named = free.find((f) => !f.used && Math.sign(f.d.amount) === Math.sign(inv.total) && carries(f.d.label, inv.number));
		if (named) {
			named.used = true;
			matched.set(inv, { f: named, exact: Math.abs(named.d.amount - inv.total) < 0.01 });
		}
	}
	for (const inv of invoices) {
		if (matched.has(inv)) continue;
		const exact = candidates(inv).find((f) => Math.abs(f.d.amount - inv.total) < 0.01);
		if (exact) {
			exact.used = true;
			matched.set(inv, { f: exact, exact: true });
		}
	}
	for (const inv of invoices) {
		if (matched.has(inv)) continue;
		const gap = (f: (typeof free)[number]) => Math.abs(f.d.amount - inv.total);
		const near = candidates(inv)
			.filter((f) => gap(f) <= Math.max(5, Math.abs(inv.total) * AMOUNT_SLACK))
			.sort((a, b) => gap(a) - gap(b))[0];
		if (near) {
			near.used = true;
			matched.set(inv, { f: near, exact: false });
		}
	}
	const rows: LedgerRow[] = invoices.map((inv) => {
		const m = matched.get(inv);
		if (m) return { date: m.f.d.date, status: m.exact ? 'ok' : 'amount', debit: m.f.d, invoice: inv };
		return { date: inv.debitDate ?? inv.date, status: windowOf(inv)[1]! >= today ? 'pending' : 'missing-debit', invoice: inv };
	});
	for (const f of free) if (!f.used) rows.push({ date: f.d.date, status: 'no-invoice', debit: f.d });
	return rows.sort((a, b) => b.date.localeCompare(a.date));
}

/** Tempo days of each colour in a season (RTE: 300 blue, 43 white, 22 red), for a price without day colours. */
export const TEMPO_SEASON_DAYS: Readonly<Record<string, number>> = { bleu: 300, blanc: 43, rouge: 22 };
const TEMPO_NAMES = ['bleu', 'blanc', 'rouge'] as const;
/** Fewest complete curve days a price mix needs. */
export const MIX_MIN_DAYS = 7;

/** Share of the kWh in each price period over complete curve days, by contract key ('hp', 'hc', 'bleu-hp'…). */
export interface ContractMix {
	/** kWh share of the off-peak hours (`range`) over all the days. */
	offPeak: number;
	days: number;
	/** kWh share of each Tempo key over the days whose colour is known (22 h–6 h priced at the colour of the day started at 6 h), and those days; empty without colours. */
	tempo: Record<string, number>;
	coloured: number;
}

/**
 * Price mix of the complete curve days of [from, to]: the off-peak share of the kWh (`range`) and,
 * given day colours (1 blue, 2 white, 3 red), each Tempo period's share; null under MIX_MIN_DAYS days.
 */
export function contractMix(curve: Readonly<Record<string, readonly number[]>>, from: string, to: string, range: [number, number], colours: Readonly<Record<string, number>> = {}): ContractMix | null {
	let kwh = 0;
	let off = 0;
	let days = 0;
	let coloured = 0;
	const tempo: Record<string, number> = {};
	let tempoKwh = 0;
	for (const d of Object.keys(curve).sort()) {
		const v = curve[d]!;
		if (d < from || d > to || v.length !== 48 || !v.every((w) => w >= 0)) continue;
		days++;
		const before = colours[addDays(d, -1)];
		const own = colours[d];
		const known = !!before && !!own;
		if (known) coloured++;
		v.forEach((w, i) => {
			const e = w / 2000;
			kwh += e;
			if (isOffPeak(i, range)) off += e;
			if (!known) return;
			const colour = TEMPO_NAMES[(i < 12 ? before : own)! - 1];
			if (!colour) return;
			const key = `${colour}-${i >= 12 && i < 44 ? 'hp' : 'hc'}`;
			tempo[key] = (tempo[key] ?? 0) + e;
			tempoKwh += e;
		});
	}
	if (days < MIX_MIN_DAYS || kwh <= 0) return null;
	for (const k of Object.keys(tempo)) tempo[k] = tempo[k]! / tempoKwh;
	return { offPeak: off / kwh, days, tempo: tempoKwh > 0 ? tempo : {}, coloured };
}

/**
 * Tariff of a contract, taxes included: its Base kWh price; with HP/HC, its two prices weighted by
 * the off-peak share of the home's load curve (`mix`); with Tempo, its six prices weighted by the
 * kWh of each period on the days whose colour is known, else the HP/HC weighting over a season's
 * usual colours (approx). Without a mix, the plain mean of its prices (approx).
 */
export function contractTariff(c: StoredContract, mix?: ContractMix | null): Tariff {
	const label = `Contrat du ${c.since.split('-').reverse().join('/')}`;
	const p = (k: string) => c.kwh[k]?.ttc;
	const round = (n: number) => Math.round(n * 10_000) / 10_000;
	const pct = (n: number) => `${Math.round(n * 100)} %`;
	if (p('base')) return { kwh: round(p('base')!), monthly: c.monthlyTTC, label };
	const tempoKeys = TEMPO_NAMES.flatMap((n) => [`${n}-hp`, `${n}-hc`]);
	const isTempo = tempoKeys.every((k) => (p(k) ?? 0) > 0);
	if (isTempo && mix && mix.coloured >= MIX_MIN_DAYS && Object.keys(mix.tempo).length) {
		const kwh = tempoKeys.reduce((s, k) => s + (mix.tempo[k] ?? 0) * p(k)!, 0);
		const red = (mix.tempo['rouge-hp'] ?? 0) + (mix.tempo['rouge-hc'] ?? 0);
		return { kwh: round(kwh), monthly: c.monthlyTTC, label, detail: `Prix moyen pondéré par ta courbe sur ${mix.coloured} jours de couleur connue (jours rouges : ${pct(red)} des kWh)` };
	}
	if (isTempo && mix) {
		const season = Object.values(TEMPO_SEASON_DAYS).reduce((s, n) => s + n, 0);
		const kwh = TEMPO_NAMES.reduce((s, n) => s + (TEMPO_SEASON_DAYS[n]! / season) * (p(`${n}-hp`)! * (1 - mix.offPeak) + p(`${n}-hc`)! * mix.offPeak), 0);
		return { kwh: round(kwh), monthly: c.monthlyTTC, label, approx: true, detail: `≈ prix moyen : couleurs des jours inconnues, saison type (300 bleus, 43 blancs, 22 rouges) et ${pct(mix.offPeak)} de ta conso en heures creuses` };
	}
	if (p('hp') && p('hc') && mix) return { kwh: round(p('hp')! * (1 - mix.offPeak) + p('hc')! * mix.offPeak), monthly: c.monthlyTTC, label, detail: `Prix moyen pondéré par ta courbe : ${pct(mix.offPeak)} des kWh en heures creuses sur ${mix.days} jours` };
	const prices = Object.values(c.kwh).map((x) => x.ttc);
	const kwh = prices.length ? prices.reduce((s, x) => s + x, 0) / prices.length : 0;
	return { kwh: round(kwh), monthly: c.monthlyTTC, label, ...(prices.length > 1 ? { approx: true, detail: '≈ moyenne simple des prix du contrat : pas encore assez de courbe pour les pondérer' } : {}) };
}

export interface PriceDrift {
	invoice: StoredInvoice;
	/** Tariff option compared on the invoice and in the contract (base, hp, hc…). */
	option?: string;
	agreedOption?: string;
	/** Invoice over contract minus one, excl. taxes (0.046 = 4.6 % more); set only above the threshold. */
	kwhGap?: number;
	subscriptionGap?: number;
	/** Extra cost per year incl. 20 % VAT at `kwhYear`. */
	perYear: number;
}

/** Threshold above which a billed price differs from the contract. */
const DRIFT = 0.01;

/**
 * Latest invoice of the contract's supplier billed after the contract date against the contract
 * prices (excl. taxes): only prices billed more than 1 % ABOVE the contract count (a lower price is
 * no complaint); null when none. The kWh option is matched by key, or one against one when each
 * side has a single option (labels worded differently).
 */
export function priceDrift(contract: StoredContract | undefined, invoices: readonly StoredInvoice[], kwhYear: number): PriceDrift | null {
	if (!contract) return null;
	const known = (s: string) => s !== 'Fournisseur';
	const inv = [...invoices].reverse().find((i) => i.from >= contract.since && (!known(contract.supplier) || !known(i.supplier) || i.supplier === contract.supplier));
	if (!inv) return null;
	const billedKeys = Object.keys(inv.supplyHT ?? {});
	const agreedKeys = Object.keys(contract.kwh);
	const shared = agreedKeys.find((k) => billedKeys.includes(k));
	const pair = shared ? [shared, shared] : billedKeys.length === 1 && agreedKeys.length === 1 ? [billedKeys[0]!, agreedKeys[0]!] : null;
	const billed = pair ? inv.supplyHT![pair[0]!]! : undefined;
	const agreed = pair ? contract.kwh[pair[1]!]!.ht : undefined;
	const kwhGap = billed !== undefined && agreed ? billed / agreed - 1 : undefined;
	const monthlyBilled = inv.subscriptionYearHT !== undefined ? inv.subscriptionYearHT / 12 : undefined;
	const subscriptionGap = monthlyBilled !== undefined && contract.monthlyHT ? monthlyBilled / contract.monthlyHT - 1 : undefined;
	const over = (g: number | undefined) => g !== undefined && g > DRIFT;
	if (!over(kwhGap) && !over(subscriptionGap)) return null;
	const perYear = ((over(kwhGap) ? (billed! - agreed!) * kwhYear : 0) + (over(subscriptionGap) ? (monthlyBilled! - contract.monthlyHT) * 12 : 0)) * 1.2;
	return {
		invoice: inv,
		...(pair ? { option: pair[0]!, agreedOption: pair[1]! } : {}),
		...(over(kwhGap) ? { kwhGap } : {}),
		...(over(subscriptionGap) ? { subscriptionGap } : {}),
		perYear: Math.round(perYear * 100) / 100
	};
}

export interface GasSummary {
	/** Fixed monthly instalment, null when the debits vary. */
	instalment: number | null;
	/** Paid over the period (refunds deducted). */
	paid: number;
	count: number;
	/** One-off debits or refunds of the period (yearly adjustment), newest first. */
	adjustments: EnergyDebit[];
	/** One-off debits over the whole history (empty without a fixed instalment). */
	oneOffs: Set<EnergyDebit>;
}

/**
 * Gas over a period of months, the instalment read as of the month after the period: what was paid
 * and the adjustments. An adjustment is a refund or a one-off amount: no other debit within two
 * months has the same amount (a new instalment level repeats, so it is not one), except the latest
 * debit when it falls on the instalments' usual day (the first one at a new level). With `billing`
 * (billingMonths), debits count in their billing month and its one-offs are the adjustments.
 */
export function gasSummary(debits: readonly EnergyDebit[], fromMonth: string, toMonth: string, billing?: ReadonlyMap<EnergyDebit, BillingSlot>): GasSummary {
	const instalment = detectInstalment(debits, `${addMonths(`${toMonth}-01`, 1).slice(0, 7)}-01`);
	const sorted = [...debits].sort((a, b) => a.date.localeCompare(b.date));
	const oneOff = billing ? new Set(sorted.filter((d) => billing.get(d)?.oneOff)) : instalment === null ? new Set<EnergyDebit>() : gasOneOffs(sorted);
	const inPeriod = sorted.filter((d) => monthOfDebit(d, billing) >= fromMonth && monthOfDebit(d, billing) <= toMonth);
	return {
		instalment,
		paid: Math.round(inPeriod.reduce((s, d) => s + d.amount, 0) * 100) / 100,
		count: inPeriod.length,
		adjustments: inPeriod.filter((d) => oneOff.has(d)).reverse(),
		oneOffs: oneOff
	};
}

/** One-off gas debits (adjustments, refunds) of a list sorted by date; see gasSummary. */
export function gasOneOffs(sorted: readonly EnergyDebit[]): Set<EnergyDebit> {
	const repeats = (d: EnergyDebit) => sorted.some((o) => o !== d && Math.abs(o.amount - d.amount) <= 1 && Math.abs(daysBetween(o.date, d.date)) <= 62);
	const usualDays = sorted.filter(repeats).map((d) => Number(d.date.slice(8, 10))).sort((a, b) => a - b);
	const usualDay = usualDays[Math.floor(usualDays.length / 2)];
	const newLevel = (d: EnergyDebit) => d === sorted.at(-1) && d.amount > 0 && usualDay !== undefined && Math.abs(Number(d.date.slice(8, 10)) - usualDay) <= 4;
	return new Set(sorted.filter((d) => d.amount < 0 || (!repeats(d) && !newLevel(d))));
}

/**
 * Gas spending of a period against the same months a year before, months not over yet left out on
 * both sides and `oneOffs` too (with a fixed instalment, gasSummary's adjustments: billed on actual
 * use, every debit counts); null when the history does not reach back a year or a side is empty.
 * With `billing`, debits count in their billing month.
 */
export function gasYearRatio(debits: readonly EnergyDebit[], fromMonth: string, toMonth: string, today: string, oneOffs?: ReadonlySet<EnergyDebit>, billing?: ReadonlyMap<EnergyDebit, BillingSlot>): number | null {
	const current = today.slice(0, 7);
	const end = toMonth < current ? toMonth : addMonths(`${current}-01`, -1).slice(0, 7);
	if (end < fromMonth) return null;
	const back = (m: string) => addMonths(`${m}-01`, -12).slice(0, 7);
	const sorted = [...debits].sort((a, b) => a.date.localeCompare(b.date));
	if (!sorted.length || sorted[0]!.date.slice(0, 7) > back(fromMonth)) return null;
	const oneOff = oneOffs ?? new Set<EnergyDebit>();
	const sum = (a: string, b: string) => sorted.filter((d) => !oneOff.has(d) && monthOfDebit(d, billing) >= a && monthOfDebit(d, billing) <= b).reduce((s, d) => s + d.amount, 0);
	const now = sum(fromMonth, end);
	const before = sum(back(fromMonth), back(end));
	return now > 0 && before > 0 ? now / before : null;
}

/** Longest window of a load curve call (Enedis). */
export const CURVE_WINDOW_DAYS = 7;
/** Days of load curve kept. */
export const CURVE_KEEP_DAYS = 730;
/** First day a curve sync asks for: the oldest incomplete day of the last three, else the day after the last stored one, never older than CURVE_KEEP_DAYS. */
export function curveSyncStart(days: Record<string, number[]>, today: string, firstDays: number): string {
	const oldest = addDays(today, -CURVE_KEEP_DAYS);
	const keys = Object.keys(days).sort();
	if (!keys.length) return addDays(today, -firstDays);
	const holes = keys.slice(-3).filter((d) => days[d]!.some((w) => w < 0));
	const start = holes[0] ?? addDays(keys.at(-1)!, 1);
	return start < oldest ? oldest : start;
}

/** Days asked per step of the walk back through the curve history. */
export const CURVE_HISTORY_CHUNK = 28;
/** Empty chunks in a row that end the walk (about three months without curve). */
export const HISTORY_MISSES = 3;

/**
 * Next older range [start, end[ of load curve to ask, walking back from the oldest day asked (or
 * stored) to the kept window; null once done, before any stored day or when the window is reached.
 */
export function curveHistoryWindow(curve: LoadCurve, today: string): [string, string] | null {
	if (curve.historyDone) return null;
	const from = curve.historyFrom ?? Object.keys(curve.days).sort()[0];
	const oldest = addDays(today, -CURVE_KEEP_DAYS);
	if (!from || from <= oldest) return null;
	const start = addDays(from, -CURVE_HISTORY_CHUNK);
	return [start < oldest ? oldest : start, from];
}

/** Default off-peak range: 22 h–6 h. */
export const DEFAULT_OFF_PEAK: [number, number] = [44, 12];
/** Regulated « Tarif bleu » off-peak option, 6 kVA, August 2026 (same subscription as Base), compared with the regulated Base price. */
export const TRV_OFF_PEAK = { peak: 0.2142, offPeak: 0.1589, base: DEFAULT_TARIFF.kwh, label: 'Tarif bleu HP/HC 6 kVA, août 2026' };
/** Off-peak share above which the regulated HP/HC option costs less than Base. */
export const OFF_PEAK_BREAK_EVEN = (TRV_OFF_PEAK.peak - TRV_OFF_PEAK.base) / (TRV_OFF_PEAK.peak - TRV_OFF_PEAK.offPeak);

/**
 * Load curve points (`d` = end of the half hour « AAAA-MM-JJ HH:MM:SS », `v` = average W; or the
 * Enedis v5 `interval_reading` shape with `date` and `value`) by day:
 * 48 values per day, -1 where missing; the point ending at midnight closes the previous day. On the
 * autumn clock change the repeated local half hours (2 h–3 h) are added up, so the day keeps its
 * energy; any other repeated point replaces the first.
 */
export function parseCurve(body: unknown): Record<string, number[]> {
	const out: Record<string, number[]> = {};
	if (!body || typeof body !== 'object') return out;
	const { grandeur, interval_reading } = body as { grandeur?: unknown; interval_reading?: unknown };
	let points: { d: unknown; v: unknown }[] = [];
	if (Array.isArray(grandeur)) {
		const power = grandeur.find((g) => g && typeof g === 'object' && (g as { unite?: unknown }).unite === 'W') ?? grandeur[0];
		const list = power && typeof power === 'object' ? (power as { points?: unknown }).points : undefined;
		if (Array.isArray(list)) points = list.filter((p) => p && typeof p === 'object').map((p) => ({ d: (p as { d?: unknown }).d, v: (p as { v?: unknown }).v }));
	} else if (Array.isArray(interval_reading)) {
		points = interval_reading.filter((p) => p && typeof p === 'object').map((p) => ({ d: (p as { date?: unknown }).date, v: (p as { value?: unknown }).value }));
	}
	const seen = new Set<string>();
	for (const p of points) {
		const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/.exec(String(p.d ?? ''));
		const v = Number(p.v);
		if (!m || !Number.isFinite(v) || v < 0) continue;
		let day = m[1]!;
		let slot = (Number(m[2]) * 60 + Number(m[3])) / 30 - 1;
		if (!Number.isInteger(slot) || slot > 47) continue;
		if (slot < 0) {
			day = addDays(day, -1);
			slot = 47;
		}
		const row = (out[day] ??= Array.from({ length: 48 }, () => -1));
		const key = `${day} ${slot}`;
		row[slot] = seen.has(key) && (slot === 4 || slot === 5) && isAutumnClockChange(day) ? row[slot]! + Math.round(v) : Math.round(v);
		seen.add(key);
	}
	return out;
}

/** Days of both curves (a fresh half hour wins, a missing one keeps the stored value), only the latest CURVE_KEEP_DAYS kept. */
export function mergeCurve(old: Record<string, number[]>, fresh: Record<string, number[]>): Record<string, number[]> {
	const all: Record<string, number[]> = { ...old };
	for (const [d, slots] of Object.entries(fresh)) all[d] = old[d] ? slots.map((w, i) => (w >= 0 ? w : old[d]![i]!)) : slots;
	const keep = Object.keys(all).sort().slice(-CURVE_KEEP_DAYS);
	return Object.fromEntries(keep.map((d) => [d, all[d]!]));
}

/** Complete days (48 values) of a curve between two ISO days included. */
function curveDays(curve: Record<string, number[]>, from: string, to: string): number[][] {
	return Object.keys(curve)
		.filter((d) => d >= from && d <= to)
		.map((d) => curve[d]!)
		.filter((v) => v.every((x) => x >= 0));
}

export interface DayProfile {
	/** Average W of each half hour over the days. */
	slots: number[];
	days: number;
	/** Standby: median over the days of the lowest half hour (W). */
	standby: number;
	/** Highest average half hour and its index. */
	peak: { slot: number; watts: number };
}

/** Average day of a period; null without a complete day. */
export function dayProfile(curve: Record<string, number[]>, from: string, to: string): DayProfile | null {
	const days = curveDays(curve, from, to);
	if (!days.length) return null;
	const slots = Array.from({ length: 48 }, (_, i) => Math.round(days.reduce((s, d) => s + d[i]!, 0) / days.length));
	const lows = days.map((d) => Math.min(...d)).sort((a, b) => a - b);
	const peakSlot = slots.reduce((best, w, i) => (w > slots[best]! ? i : best), 0);
	return { slots, days: days.length, standby: lows[Math.floor(lows.length / 2)]!, peak: { slot: peakSlot, watts: slots[peakSlot]! } };
}

/** Half hour index is in the off-peak range [start, end[ (wrapping past midnight). */
export function isOffPeak(slot: number, [start, end]: [number, number]): boolean {
	return start <= end ? slot >= start && slot < end : slot >= start || slot < end;
}

export interface OffPeakCheck {
	kwh: number;
	offPeakKwh: number;
	share: number;
	/** Energy cost over the period at the regulated Base and HP/HC prices (same subscription, like for like). */
	base: number;
	peakOffPeak: number;
	days: number;
}

/** What the regulated off-peak option would have cost against the regulated Base over the complete days of a period. */
export function offPeakCheck(curve: Record<string, number[]>, from: string, to: string, range: [number, number]): OffPeakCheck | null {
	const days = curveDays(curve, from, to);
	if (!days.length) return null;
	let kwh = 0;
	let off = 0;
	for (const d of days)
		d.forEach((w, i) => {
			const e = w / 2000;
			kwh += e;
			if (isOffPeak(i, range)) off += e;
		});
	return {
		kwh,
		offPeakKwh: off,
		share: kwh ? off / kwh : 0,
		base: kwh * TRV_OFF_PEAK.base,
		peakOffPeak: (kwh - off) * TRV_OFF_PEAK.peak + off * TRV_OFF_PEAK.offPeak,
		days: days.length
	};
}
