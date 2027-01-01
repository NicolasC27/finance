import { untrack } from 'svelte';
import { persistJson } from './storage';
import type { Transaction } from './types';
import { undoable } from './undo.svelte';
import { diskState } from './diskStorage';
import { LOCAL_HEADERS, describeFailure, serverError } from './localApi';
import { todayIso } from './rangeCalendar';
import { categorize, txKey } from './categories';
import { setSubcategoryHook, subcategorize } from './subcategories';
import { merchantKey } from './merchant';
import { signedAmount } from './data';
import { budgetState } from './budget.svelte';
import { rulesState } from './rules.svelte';
import { getMerchantCategoryMap, getTransactions } from './store.svelte';
import { getBudgetTransactions } from './transfers.svelte';
import { parseGrdfSheet } from './gazpar';
import { DEFAULT_OFF_PEAK, DEFAULT_TARIFF, addDays, contractMix, contractTariff, type ContractMix, defaultExcludedStreams, isFiledEnergyDebit, isSupplierMerchant, streamMerchant, streamOf, supplierWords, referencePrefix, streamKey, type StoredContract, mergeInvoices, mergeReadings, sanitizeLinky, syncStart, type Billing, type EnergyDebit, type HomeEquipment, type GasMeter, type LoadCurve, mergeCurve, curveSyncStart, curveHistoryWindow, dailyHistoryWindow, dailyHistoryStep, DAILY_HISTORY_DAYS, HISTORY_MIN_DAYS, WINDOW_DAYS, HISTORY_MISSES, sanitizeCurve, type LinkyData, type Reading, type StoredInvoice, type Tariff, isGasInvoice, invoiceTariff } from './linky';
import { readEnergyContract, readEnergyInvoice } from './pdfEnergy';
import { storeDocument } from './vault';
import { tempoState } from './tempo.svelte';
import { formatDate, formatEUR } from './format';

/**
 * Linky, app side: readings stored in `budget:linky` (encrypted database), synced from the local
 * server while a Conso API token is in the keyring — once yesterday's reading is in, no more call
 * that day; before (Enedis publishes it around 8 h) at most one call every two hours — and the
 * electricity debits of the budget (Énergie › Électricité & gaz, plus the energy direct debits of
 * the supplier named on the imported invoices or contract that the bank filed under Logement —
 * see isFiledEnergyDebit — minus the streams set aside as not electricity). After a failed sync the
 * next try waits an hour.
 */

const KEY = 'budget:linky';
const RETRY_MS = 60 * 60_000;
const EARLY_RETRY_MS = 2 * 60 * 60_000;

function load(): LinkyData {
	try {
		const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY);
		return sanitizeLinky(raw ? JSON.parse(raw) : null) ?? { prm: '', readings: [] };
	} catch {
		return { prm: '', readings: [] };
	}
}

export type LinkyFailure = 'token' | 'enedis' | 'request' | 'network' | 'no-token' | 'keyring' | '';

export const linkyState = $state({
	data: load(),
	syncing: false,
	error: '',
	failure: '' as LinkyFailure,
	gasSyncing: false,
	gasError: '',
	gasFailure: '' as GasFailure
});

/** Reactive copy of the server's secret flags (diskState is plain, so pages would not follow it). */
const secretFlags = $state({ linky: diskState.secrets.linky, grdf: diskState.secrets.grdf });
function setSecretFlag(name: 'linky' | 'grdf', on: boolean): void {
	diskState.secrets[name] = on;
	secretFlags[name] = on;
}

export type GasFailure = 'credentials' | 'changed' | 'down' | 'no-credentials' | 'keyring' | 'network' | '';
let lastGasFailureAt = 0;
/** A forced sync asked while one runs (new account): it runs again once that one ends. */
let gasRerun = false;

export const hasGrdfCredentials = (): boolean => secretFlags.grdf;

async function callGas<T>(path: string, init?: RequestInit, quiet = false): Promise<T> {
	const res = await fetch(path, { ...init, headers: { ...LOCAL_HEADERS, 'content-type': 'application/json' }, cache: 'no-store' });
	const body = (await res.json().catch(() => ({}))) as T & { error?: unknown; message?: unknown; code?: unknown };
	if (!res.ok) {
		if (quiet) throw Object.assign(new Error(serverError(body, res.status)), { code: typeof body.code === 'string' ? body.code : undefined });
		linkyState.gasFailure = typeof body.code === 'string' ? (body.code as GasFailure) : 'down';
		throw new Error(serverError(body, res.status));
	}
	return body;
}

function saveGas(patch: Partial<GasMeter>): void {
	save({ gas: { ...(linkyState.data.gas ?? { readings: [] }), ...patch } });
}

/** Signs in to GRDF on the server (last week read as a test), keeps the credentials in the keyring, then syncs. */
export async function saveGrdfCredentials(email: string, password: string): Promise<void> {
	linkyState.gasFailure = '';
	const body = await callGas<{ pce: string }>('/__secrets/grdf', { method: 'PUT', body: JSON.stringify({ email, password }) });
	setSecretFlag('grdf', true);
	linkyState.gasError = '';
	const same = linkyState.data.gas?.pce === body.pce || !linkyState.data.gas?.pce;
	saveGas({ pce: body.pce, readings: same ? (linkyState.data.gas?.readings ?? []) : [], syncedOn: undefined, triedAt: undefined, ...(same ? {} : { historyFrom: undefined, historyDone: undefined }) });
	if (!same) gasHistoryHalted = false;
	lastGasFailureAt = 0;
	await syncGas(true);
}

export async function forgetGrdfCredentials(): Promise<void> {
	await callGas('/__secrets/grdf', { method: 'DELETE' });
	setSecretFlag('grdf', false);
	linkyState.gasError = '';
	linkyState.gasFailure = '';
}

/** New gas readings once a day (GRDF publishes them one or two days late; before that, a try every two hours). */
export async function syncGas(force = false): Promise<void> {
	if (!hasGrdfCredentials()) return;
	if (linkyState.gasSyncing) {
		gasRerun ||= force;
		return;
	}
	const today = todayIso();
	const now = Date.now();
	const gas = linkyState.data.gas;
	if (!force && (gas?.syncedOn === today || now - lastGasFailureAt < RETRY_MS || now - (gas?.triedAt ?? 0) < EARLY_RETRY_MS)) {
		void walkGasHistory();
		return;
	}
	const oldest = addDays(today, -DAILY_HISTORY_DAYS);
	const next = syncStart(gas?.readings ?? [], today);
	const start = next < oldest ? oldest : next;
	const end = addDays(today, -1);
	if (start > end) {
		saveGas({ syncedOn: today, triedAt: undefined });
		void walkGasHistory();
		return;
	}
	linkyState.gasSyncing = true;
	linkyState.gasFailure = '';
	let synced = false;
	try {
		const asked = linkyState.data.gas?.pce;
		const body = await callGas<{ pce: string; readings: Reading[] }>(`/__grdf/daily?start=${start}&end=${end}${force ? '&fresh=1' : ''}`);
		if (linkyState.data.gas?.pce !== asked) return;
		const readings = mergeReadings(linkyState.data.gas?.readings ?? [], body.readings ?? []);
		const complete = (readings.at(-1)?.[0] ?? '') >= addDays(today, -2);
		saveGas({ pce: body.pce, readings, ...(complete ? { syncedOn: today, triedAt: undefined } : { triedAt: now }) });
		linkyState.gasError = '';
		synced = true;
	} catch (e) {
		const set = linkyState.gasFailure as GasFailure;
		const failure: GasFailure = e instanceof Error && set ? set : 'network';
		linkyState.gasFailure = failure;
		linkyState.gasError = describeFailure(e);
		lastGasFailureAt = Date.now();
		if (failure === 'no-credentials') setSecretFlag('grdf', false);
	} finally {
		linkyState.gasSyncing = false;
		if (gasRerun) {
			gasRerun = false;
			void syncGas(true);
		} else if (synced) void walkGasHistory();
	}
}

let walkingGas = false;
/** The gas walk back failed or met another meter: no more tries until the app reloads. */
let gasHistoryHalted = false;

/**
 * Older gas readings, a year per step back to DAILY_HISTORY_DAYS (GRDF dates are inclusive): a range
 * GRDF answers with an unreadable reply (dates before the contract) is asked again halved down to
 * HISTORY_MIN_DAYS, then the walk stops for good; it also stops for good when a step brings nothing,
 * for this session on a network, sign-in or meter problem. Its failures never touch the sync banner.
 */
async function walkGasHistory(): Promise<void> {
	if (walkingGas || gasHistoryHalted || !hasGrdfCredentials()) return;
	walkingGas = true;
	try {
		let size = WINDOW_DAYS;
		for (let w = gasWindow(size); w && !linkyState.gasSyncing; w = gasWindow(size)) {
			const [start, end] = w;
			const pce = linkyState.data.gas?.pce;
			let got: Reading[];
			try {
				const body = await callGas<{ pce: string; readings: Reading[] }>(`/__grdf/daily?start=${start}&end=${addDays(end, -1)}`, undefined, true);
				if (!pce || body.pce !== pce || linkyState.data.gas?.pce !== pce) {
					gasHistoryHalted = true;
					break;
				}
				got = body.readings ?? [];
			} catch (e) {
				if ((e as { code?: unknown }).code !== 'changed') throw e;
				if (size > HISTORY_MIN_DAYS) {
					size = Math.max(HISTORY_MIN_DAYS, Math.ceil(size / 2));
					continue;
				}
				got = [];
			}
			saveGas({ readings: mergeReadings(linkyState.data.gas?.readings ?? [], got), ...dailyHistoryStep(start, end, got) });
		}
	} catch {
		gasHistoryHalted = true;
	} finally {
		walkingGas = false;
	}
}

const gasWindow = (size: number) => (linkyState.data.gas ? dailyHistoryWindow(linkyState.data.gas, todayIso(), size) : null);

let lastFailureAt = 0;

undoable(KEY, () => (linkyState.data = load()));

function save(patch: Partial<LinkyData>): void {
	linkyState.data = { ...linkyState.data, ...patch };
	persistJson(KEY, linkyState.data);
}

export const hasLinkyToken = (): boolean => secretFlags.linky;

/** Imported electricity invoices, oldest first. */
export const electricityInvoices = (): StoredInvoice[] => (linkyState.data.invoices ?? []).filter((i) => !isGasInvoice(i));
/** Imported gas invoices, oldest first. */
export const gasInvoices = (): StoredInvoice[] => (linkyState.data.invoices ?? []).filter(isGasInvoice);
/** Latest imported electricity invoice. */
export const lastInvoice = (): StoredInvoice | undefined => electricityInvoices().at(-1);

/** Gas tariff: the latest gas invoice, its kWh price replaced by the one typed in the settings; null without either. */
export function gasTariff(): Tariff | null {
	const inv = gasInvoices().at(-1);
	const typed = linkyState.data.gasPrice;
	if (!inv) return typed ? { kwh: typed, monthly: 0, label: 'Prix saisi' } : null;
	const t = invoiceTariff(inv, `Facture ${inv.supplier} du ${formatDate(inv.date)}`);
	return typed ? { ...t, kwh: typed, label: 'Prix saisi' } : t;
}

let mixCache: { days: unknown; colours: unknown; offPeak: unknown; mix: ContractMix | null } | null = null;
/** Price mix of the last 365 days of load curve (off-peak share, Tempo periods on the days with a known colour), kept while its inputs stay the same. */
function curveMix(): ContractMix | null {
	const days = curveState.curve.days;
	const colours = tempoState.log.days;
	const offPeak = curveState.curve.offPeak;
	if (mixCache && mixCache.days === days && mixCache.colours === colours && mixCache.offPeak === offPeak) return mixCache.mix;
	const last = Object.keys(days).sort().at(-1);
	const mix = last ? contractMix(days, addDays(last, -364), last, offPeak ?? DEFAULT_OFF_PEAK, colours) : null;
	mixCache = { days, colours, offPeak, mix };
	return mix;
}

/**
 * Tariff typed by hand, else the newer of the latest invoice and the contract (a renewal after the
 * last billed day wins; several prices weighted by the load curve), else the regulated one.
 */
export function linkyTariff(): Tariff {
	if (linkyState.data.tariff) return linkyState.data.tariff;
	const inv = lastInvoice();
	const contract = linkyState.data.contract;
	if (contract && (!inv || contract.since > inv.to)) return contractTariff(contract, Object.keys(contract.kwh).length > 1 ? curveMix() : null);
	return inv ? { kwh: inv.kwhPrice, monthly: inv.monthly, label: `Facture ${inv.supplier} du ${formatDate(inv.date)}` } : DEFAULT_TARIFF;
}

export function setBilling(b: Billing | null): void {
	save({ billing: b ?? undefined });
}

/** Gas price per kWh typed in the settings; null forgets it. */
export function setGasPrice(price: number | null): void {
	save({ gasPrice: price !== null && price > 0 && price < 1 ? price : undefined });
}

/** Month (1–12) of an energy's yearly settlement set by hand; null goes back to the derived date. */
export function setRegulMonth(energy: 'gas' | 'elec', month: number | null): void {
	const next = { ...linkyState.data.regulMonths };
	if (month !== null && Number.isInteger(month) && month >= 1 && month <= 12) next[energy] = month;
	else delete next[energy];
	save({ regulMonths: Object.keys(next).length ? next : undefined });
}

/** Where the Essentiel gas chart draws the outdoor temperature. */
export function setTempStyle(style: 'band' | 'over'): void {
	save({ tempStyle: style === 'over' ? 'over' : undefined });
}

/** One answer of the home questionnaire; null clears it (back to detection). */
export function setHomeAnswer<K extends keyof HomeEquipment>(key: K, value: HomeEquipment[K] | null): void {
	const home = { ...linkyState.data.home };
	if (value === null) delete home[key];
	else home[key] = value;
	save({ home });
}

const safe = (s: string) => s.replace(/[^A-Za-z0-9-]/g, '');

/** Electricity and gas invoices and contracts (PDF) and GRDF daily gas exports (Excel): read in the page, kept in `budget:linky`, originals stored in the vault; one summary line per file. */
export async function importEnergyDocuments(files: File[]): Promise<string[]> {
	const { extractPdfPages } = await import('./pdfNatixis');
	const lines: string[] = [];
	const read: StoredInvoice[] = [];
	let contract: StoredContract | undefined;
	let gasRead: Reading[] = [];
	for (const f of files) {
		try {
			if (/\.xlsx$/i.test(f.name)) {
				const { parseXlsx } = await import('./xlsxCore');
				const g = parseGrdfSheet(await parseXlsx(await f.arrayBuffer()));
				if ('error' in g) lines.push(`${f.name} : ${g.error}`);
				else {
					gasRead = mergeReadings(gasRead, g);
					lines.push(`Gaz GRDF : ${g.length} jours, du ${formatDate(g[0]![0])} au ${formatDate(g.at(-1)![0])}`);
				}
				continue;
			}
			const pages = await extractPdfPages(await f.arrayBuffer());
			const doc = readEnergyInvoice(pages);
			if (!('error' in doc)) {
				const { history: _history, option: _option, power: _power, ...inv } = doc;
				read.push(inv);
				const stored = await storeDocument(`energie/${inv.date}-${safe(inv.number)}.pdf`, f);
				const plan = doc.schedule?.length ? ` · échéancier ${doc.schedule.length} × ${formatEUR(doc.schedule[0]!.amount)}` : '';
				lines.push(`Facture ${doc.energy === 'gas' ? 'de gaz ' : ''}${doc.supplier} du ${formatDate(doc.date)} : ${Math.round(doc.kwh)} kWh${plan}${stored ? ' · rangée au coffre' : ''}`);
				continue;
			}
			const c = readEnergyContract(pages);
			if ('error' in c) {
				lines.push(`${f.name} : ${doc.error} ; ${c.error}`);
				continue;
			}
			const newest = [linkyState.data.contract?.since, contract?.since].every((d) => !d || c.since >= d);
			if (newest) contract = c;
			const stored = await storeDocument(`energie/contrat-${c.since}-${safe(c.number)}.pdf`, f);
			lines.push(`Contrat du ${formatDate(c.since)}${c.offer ? ` (${c.offer})` : ''}${newest ? '' : ' : plus ancien que celui enregistré, pas utilisé'}${stored ? ' · rangé au coffre' : ''}`);
		} catch (e) {
			lines.push(`${f.name} : lecture impossible (${e instanceof Error ? e.message : String(e)})`);
		}
	}
	const invoices = read.length ? mergeInvoices(linkyState.data.invoices ?? [], read) : linkyState.data.invoices;
	const current = linkyState.data.contract;
	if (contract && contract.supplier === 'Fournisseur') contract = { ...contract, supplier: invoices?.filter((i) => !isGasInvoice(i)).at(-1)?.supplier ?? current?.supplier ?? 'Fournisseur' };
	const keep = contract && (!current || contract.since >= current.since) ? contract : current;
	if (read.length || keep !== current) save({ ...(invoices ? { invoices } : {}), ...(keep ? { contract: keep } : {}) });
	if (gasRead.length) saveGas({ readings: mergeReadings(linkyState.data.gas?.readings ?? [], gasRead) });
	return lines;
}

export function removeContract(): void {
	save({ contract: undefined });
}

export function removeInvoice(number: string): void {
	save({ invoices: (linkyState.data.invoices ?? []).filter((i) => i.number !== number) });
}

async function call<T>(path: string, init?: RequestInit, quiet = false): Promise<T> {
	const res = await fetch(path, { ...init, headers: { ...LOCAL_HEADERS, 'content-type': 'application/json' }, cache: 'no-store' });
	const body = (await res.json().catch(() => ({}))) as T & { error?: unknown; message?: unknown; code?: unknown };
	if (!res.ok) {
		const code = typeof body.code === 'string' ? (body.code as LinkyFailure) : undefined;
		if (!quiet) linkyState.failure = code ?? 'request';
		throw Object.assign(new Error(serverError(body, res.status)), { code });
	}
	return body;
}

function fail(e: unknown): void {
	if (!(e instanceof Error) || !linkyState.failure) linkyState.failure = 'network';
	linkyState.error = describeFailure(e);
	lastFailureAt = Date.now();
	if (linkyState.failure === 'no-token') setSecretFlag('linky', false);
}

/** Tests the token (last week of readings), has the server keep it in the keyring, then syncs from the last stored reading (two years back for a new meter). */
export async function saveLinkyToken(token: string): Promise<void> {
	linkyState.failure = '';
	const body = await call<{ prm: string }>('/__secrets/linky', { method: 'PUT', body: JSON.stringify({ token }) });
	setSecretFlag('linky', true);
	linkyState.error = '';
	const sameMeter = linkyState.data.prm === body.prm;
	save({ prm: body.prm, readings: sameMeter ? linkyState.data.readings : [], syncedOn: undefined, triedAt: undefined, ...(sameMeter ? {} : { historyFrom: undefined, historyDone: undefined }) });
	if (!sameMeter) dailyHistoryHalted = false;
	lastFailureAt = 0;
	await syncLinky(true);
}

/** Makes the server forget the token; the readings already stored stay. */
export async function forgetLinkyToken(): Promise<void> {
	await call('/__secrets/linky', { method: 'DELETE' });
	setSecretFlag('linky', false);
	linkyState.error = '';
	linkyState.failure = '';
}

/** New readings since the last one, once a day (`force`: even when already synced today). */
export async function syncLinky(force = false): Promise<void> {
	if (!hasLinkyToken() || linkyState.syncing) return;
	const today = todayIso();
	const now = Date.now();
	if (!force && (linkyState.data.syncedOn === today || now - lastFailureAt < RETRY_MS || now - (linkyState.data.triedAt ?? 0) < EARLY_RETRY_MS)) {
		void walkDailyHistory();
		return;
	}
	const start = syncStart(linkyState.data.readings, today);
	if (start >= today) {
		save({ syncedOn: today, triedAt: undefined });
		void walkDailyHistory();
		return;
	}
	linkyState.syncing = true;
	linkyState.failure = '';
	let synced = false;
	try {
		const body = await call<{ prm: string; readings: Reading[] }>(`/__linky/daily?start=${start}&end=${today}`);
		const sameMeter = !linkyState.data.prm || linkyState.data.prm === body.prm;
		const readings = mergeReadings(sameMeter ? linkyState.data.readings : [], body.readings ?? []);
		const complete = (readings.at(-1)?.[0] ?? '') >= addDays(today, -1);
		save({ prm: body.prm, readings, ...(sameMeter ? {} : { historyFrom: undefined, historyDone: undefined }), ...(complete ? { syncedOn: today, triedAt: undefined } : { triedAt: now }) });
		linkyState.error = '';
		void syncCurve(force);
		synced = true;
	} catch (e) {
		fail(e);
	} finally {
		linkyState.syncing = false;
	}
	if (synced) void walkDailyHistory();
}

let walkingDaily = false;
/** The daily walk back failed or met another meter: no more tries until the app reloads. */
let dailyHistoryHalted = false;

/**
 * Older daily readings, a year per call back to DAILY_HISTORY_DAYS (the first sync asks two
 * years): a range Conso API refuses (it starts before the contract or the consent) is asked again
 * halved, down to HISTORY_MIN_DAYS; stops for good when a call brings nothing or the shortest range
 * is refused, for this session on any other error or another meter. Its failures never touch the
 * sync banner.
 */
async function walkDailyHistory(): Promise<void> {
	if (walkingDaily || dailyHistoryHalted || !hasLinkyToken()) return;
	walkingDaily = true;
	try {
		let size = WINDOW_DAYS;
		for (let w = dailyHistoryWindow(linkyState.data, todayIso(), size); w && !linkyState.syncing; w = dailyHistoryWindow(linkyState.data, todayIso(), size)) {
			const [start, end] = w;
			const prm = linkyState.data.prm;
			let got: Reading[];
			try {
				const body = await call<{ prm: string; readings: Reading[] }>(`/__linky/daily?start=${start}&end=${end}`, undefined, true);
				if (!prm || body.prm !== prm || linkyState.data.prm !== prm) {
					dailyHistoryHalted = true;
					break;
				}
				got = body.readings ?? [];
			} catch (e) {
				if ((e as { code?: unknown }).code !== 'request') throw e;
				if (size > HISTORY_MIN_DAYS) {
					size = Math.max(HISTORY_MIN_DAYS, Math.ceil(size / 2));
					continue;
				}
				got = [];
			}
			save({ readings: mergeReadings(linkyState.data.readings, got), ...dailyHistoryStep(start, end, got) });
		}
	} catch {
		dailyHistoryHalted = true;
	} finally {
		walkingDaily = false;
	}
}

export function setLinkyTariff(t: Tariff | null): void {
	save({ tariff: t ?? undefined });
}

export type StreamState = 'elec' | 'gas' | 'out';

/**
 * Next state of a debit stream on a click: électricité → gaz → écarté → électricité; an old
 * merchant-wide exclusion becomes its siblings' own. Gas and electricity choices also set the budget
 * subcategory through the energy hook (a learned rule still wins); « écarté » only leaves the
 * Énergie page figures and never touches the budget.
 */
export function cycleStreamState(key: string): void {
	const m = energyStreams.merchants.find((x) => x.key === key);
	if (!m) return;
	const next: StreamState = m.state === 'elec' ? 'gas' : m.state === 'gas' ? 'out' : 'elec';
	const { excluded = [], included = [], gasStreams = [] } = linkyState.data;
	const siblings = excluded.includes(m.merchant) ? energyStreams.merchants.filter((x) => x.merchant === m.merchant && x.key !== key).map((x) => x.key) : [];
	const without = (list: string[]) => list.filter((k) => k !== key && k !== m.merchant);
	const unique = (list: string[]) => [...new Set(list)];
	save({
		excluded: unique([...without(excluded), ...siblings, ...(next === 'out' ? [key] : [])]),
		included: unique([...without(included), ...(next === 'elec' && m.autoGas ? [key] : [])]),
		gasStreams: unique([...without(gasStreams), ...(next === 'gas' && !m.autoGas ? [key] : [])])
	});
}

export interface EnergyMerchant {
	key: string;
	merchant: string;
	label: string;
	total: number;
	count: number;
	/** Electricity, gas (kept out of the electricity figures, Énergie › Gaz in the budget) or set aside. */
	state: StreamState;
	/** Gas unless chosen otherwise: another contract running beside the supplier's invoices, or a gas supplier. */
	autoGas: boolean;
}

/**
 * Contracts of the invoiced supplier read from the bank operations alone (no categories nor budget
 * filtering, both of which ask the subcategory engine, so it can ask here without a loop): its streams carrying an imported invoice prefix are electricity,
 * a stream running beside them (defaultExcludedStreams) is the gas contract.
 */
const supplierKey = $derived(JSON.stringify([(linkyState.data.invoices ?? []).map((i) => [i.number, i.supplier, i.energy ?? '']), linkyState.data.contract?.supplier ?? '']));
const supplierStreams = $derived.by(() => {
	void supplierKey;
	const { invoices: all = [], contract } = untrack(() => linkyState.data);
	const invoices = all.filter((i) => !isGasInvoice(i));
	const words = supplierWords([...all.map((i) => i.supplier), ...(contract ? [contract.supplier] : [])]);
	const prefixes = new Set(invoices.map((i) => referencePrefix(i.number)).filter(Boolean));
	const gasPrefixes = new Set(all.filter(isGasInvoice).map((i) => referencePrefix(i.number)).filter((p) => p && !prefixes.has(p)));
	if (!words.size || !prefixes.size) return { gas: new Set<string>(), prefixes, gasPrefixes, words };
	const rows: { merchant: string; prefix: string; date: string }[] = [];
	for (const tx of getTransactions()) {
		const label = tx.remittance_information.join(' ');
		const merchant = merchantKey(tx.remittance_information);
		if (merchant && isSupplierMerchant(merchant, words) && /\bPRLV\b|PRELEVEMENT/i.test(label)) rows.push({ merchant: streamMerchant(merchant, words), prefix: referencePrefix(label), date: tx.booking_date });
	}
	return { gas: defaultExcludedStreams(rows, invoices), prefixes, gasPrefixes, words };
});
/** Hand choices on streams (cheap; kept apart so a click does not rescan the operations). */
const streamChoices = $derived({
	kept: new Set(linkyState.data.included ?? []),
	handGas: new Set(linkyState.data.gasStreams ?? []),
	out: new Set(linkyState.data.excluded ?? [])
});

setSubcategoryHook(
	'energy-contracts',
	(tx) => {
		const s = supplierStreams;
		const c = streamChoices;
		if (!s.gas.size && !s.prefixes.size && !s.gasPrefixes.size && !c.handGas.size && !c.kept.size) return undefined;
		const label = tx.remittance_information.join(' ');
		const { merchant, word } = streamOf(merchantKey(tx.remittance_information) || label.slice(0, 40), s.words);
		const prefix = referencePrefix(label);
		const key = streamKey(merchant, prefix);
		if (c.handGas.has(key)) return 'gaz';
		if (c.kept.has(key)) return 'electricite-gaz';
		if (!word) return undefined;
		if (s.gas.has(key) || s.gasPrefixes.has(prefix)) return 'gaz';
		return s.prefixes.has(prefix) ? 'electricite-gaz' : undefined;
	},
	'afterRules'
);

/**
 * Energy debit streams and their state, which alone splits the page figures: electricity, gas or
 * set aside. A stream's default is gas when it runs beside the supplier's invoices or when most of
 * its debits are filed Énergie › Gaz; a hand choice wins.
 */
const energyStreams = $derived.by(() => {
	const overrides = budgetState.overrides;
	const rules = rulesState.rules;
	const mm = getMerchantCategoryMap();
	const { kept: included, handGas, out: excluded } = streamChoices;
	const { words, prefixes, gasPrefixes, gas: autoGasStreams } = supplierStreams;
	const billedPrefixes = new Set([...prefixes, ...gasPrefixes]);
	const streams = new Map<string, { merchant: string; prefix: string; gasFiled: number; debits: { d: EnergyDebit; gas: boolean }[] }>();
	for (const tx of getBudgetTransactions()) {
		const label = tx.remittance_information.join(' ');
		const { merchant, word } = streamOf(merchantKey(tx.remittance_information) || label.slice(0, 40), words);
		const category = categorize(tx, overrides, rules, mm);
		const sub = category === 'energie' ? subcategorize(tx, overrides, rules, mm) : null;
		if (sub !== 'electricite-gaz' && sub !== 'gaz' && !(word && (category === 'energie' || isFiledEnergyDebit(tx, category, billedPrefixes)))) continue;
		const prefix = referencePrefix(label);
		const key = streamKey(merchant, prefix);
		const st = streams.get(key) ?? { merchant, prefix, gasFiled: 0, debits: [] };
		const gas = sub === 'gaz' || autoGasStreams.has(key) || (!!word && gasPrefixes.has(prefix));
		if (gas) st.gasFiled++;
		st.debits.push({ d: { date: tx.booking_date, amount: -signedAmount(tx), account: tx.account, key: txKey(tx), label, stream: key }, gas });
		streams.set(key, st);
	}
	const merchants: EnergyMerchant[] = [];
	const elec: EnergyDebit[] = [];
	const gas: EnergyDebit[] = [];
	for (const [key, st] of streams) {
		const autoGas = autoGasStreams.has(key) || (!!st.prefix && gasPrefixes.has(st.prefix)) || st.gasFiled * 2 > st.debits.length;
		const hand: StreamState | null = handGas.has(key) ? 'gas' : included.has(key) ? 'elec' : excluded.has(key) || excluded.has(st.merchant) ? 'out' : null;
		const state: StreamState = hand ?? (autoGas ? 'gas' : 'elec');
		merchants.push({ key, merchant: st.merchant, label: st.prefix ? `${st.merchant} · ${st.prefix}…` : st.merchant, total: st.debits.reduce((s, x) => s + x.d.amount, 0), count: st.debits.length, state, autoGas });
		for (const x of st.debits) {
			const own = hand ?? (x.gas ? 'gas' : 'elec');
			if (own === 'elec') elec.push(x.d);
			else if (own === 'gas') gas.push(x.d);
		}
	}
	return { elec, gas, merchants: merchants.sort((a, b) => b.total - a.total) };
});

/** Electricity debits (positive) and refunds (negative) of the budget. */
export function getElectricityDebits(): EnergyDebit[] {
	return energyStreams.elec;
}

/** Debit streams counted for the page (Électricité & gaz and the supplier's energy debits), the ones set aside included. */
export function getEnergyMerchants(): EnergyMerchant[] {
	return energyStreams.merchants;
}


/** Gas debits (positive) and refunds (negative): Énergie › Gaz, the parallel contract of the invoiced supplier included. */
export function getGasDebits(): EnergyDebit[] {
	return energyStreams.gas;
}

/** Days of load curve asked the first time (the collection is rarely older). */
const CURVE_FIRST_DAYS = 60;
/**
 * The load curve has its own key (about 20 000 values): the readings, invoices and settings saved
 * in `budget:linky` do not rewrite it, and a background sync is no undo step.
 */
const CURVE_KEY = 'budget:linky-curve';
let curveSyncing = false;

function loadCurve(): LoadCurve {
	try {
		const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(CURVE_KEY);
		return sanitizeCurve(raw ? JSON.parse(raw) : null);
	} catch {
		return { days: {} };
	}
}

export const curveState = $state({ curve: loadCurve() });

function saveCurve(patch: Partial<LoadCurve>): void {
	curveState.curve = { ...curveState.curve, ...patch };
	persistJson(CURVE_KEY, curveState.curve);
}

/**
 * New load curve days once a day after the daily readings (from the oldest incomplete recent day,
 * else the day after the last one, else the last 60 days; two years at most); yesterday missing
 * (published late) → another try two hours later; a meter with no curve at all is asked once a
 * day. Another meter (new token) starts afresh. Failures stay quiet: the daily readings already
 * report the token and Enedis states.
 */
export async function syncCurve(force = false): Promise<void> {
	if (!hasLinkyToken() || curveSyncing) return;
	const today = todayIso();
	const curve = curveState.curve;
	const now = Date.now();
	if (!force && (curve.syncedOn === today || now - (curve.triedAt ?? 0) < EARLY_RETRY_MS)) {
		void walkCurveHistory();
		return;
	}
	const start = curveSyncStart(curve.days, today, CURVE_FIRST_DAYS);
	if (start >= today) {
		saveCurve({ syncedOn: today, triedAt: undefined });
		void walkCurveHistory();
		return;
	}
	curveSyncing = true;
	const failure = linkyState.failure;
	try {
		const body = await call<{ prm: string; days: Record<string, number[]> }>(`/__linky/curve?start=${start}&end=${today}${force ? '&fresh=1' : ''}`);
		const sameMeter = !curveState.curve.prm || curveState.curve.prm === body.prm;
		const days = mergeCurve(sameMeter ? curveState.curve.days : {}, body.days ?? {});
		const keys = Object.keys(days).sort();
		const last = keys.at(-1);
		const complete = !keys.length || (last! >= addDays(today, -1) && days[last!]!.every((w) => w >= 0));
		saveCurve({ prm: body.prm, days, ...(sameMeter ? {} : { historyFrom: undefined, historyDone: undefined, historyMisses: undefined }), ...(complete ? { syncedOn: today, triedAt: undefined } : { triedAt: now }) });
	} catch {
		linkyState.failure = failure;
		saveCurve({ triedAt: now });
	} finally {
		curveSyncing = false;
	}
	void walkCurveHistory();
}

let walkingHistory = false;
/** The walk failed or met another meter: no more tries until the app reloads. */
let historyHalted = false;

/**
 * Older load curve weeks, chunk after chunk back to the kept window: stops for good after
 * HISTORY_MISSES chunks in a row without curve (collection off, before the consent), for this
 * session on an error or a meter change. Its failures never touch the sync banner.
 */
async function walkCurveHistory(): Promise<void> {
	if (walkingHistory || historyHalted || !hasLinkyToken()) return;
	walkingHistory = true;
	try {
		for (let w = curveHistoryWindow(curveState.curve, todayIso()); w && !curveSyncing; w = curveHistoryWindow(curveState.curve, todayIso())) {
			const [start, end] = w;
			const body = await call<{ prm: string; days: Record<string, number[]> }>(`/__linky/curve?start=${start}&end=${end}`, undefined, true);
			const prm = curveState.curve.prm;
			if (prm && body.prm !== prm) {
				historyHalted = true;
				break;
			}
			const found = Object.keys(body.days ?? {}).some((d) => d >= start && d < end);
			const misses = found ? 0 : (curveState.curve.historyMisses ?? 0) + 1;
			saveCurve({ days: mergeCurve(curveState.curve.days, body.days ?? {}), historyFrom: start, historyMisses: misses || undefined, ...(misses >= HISTORY_MISSES ? { historyDone: true } : {}) });
		}
	} catch {
		historyHalted = true;
	} finally {
		walkingHistory = false;
	}
}

/** Off-peak hours; an empty range (start = end) is ignored. */
export function setOffPeak(range: [number, number] | null): void {
	if (range && range[0] === range[1]) return;
	saveCurve({ offPeak: range ?? undefined });
}
