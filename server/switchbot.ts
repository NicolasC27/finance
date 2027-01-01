import { createHmac, randomUUID } from 'node:crypto';
import { deleteSecret, readSecret, writeSecret } from './trousseau.ts';
import { parseDeviceList, parseStatus, switchbotFailure, isOutdoorType, type ClimateReading, type ClimateSensor, type SwitchbotDevice } from '../src/lib/switchbot.ts';
import { addPoints, toPoint, type RecentClimate } from '../src/lib/climate.ts';

/**
 * SwitchBot Cloud API v1.1, SERVER side: the token and secret of the SwitchBot app (Profil ›
 * Préférences › Options développeur) live in the system keyring and never go back to the browser.
 * Each call is signed: sign = base64(HMAC-SHA256(secret, token + t + nonce)), t in ms, sent with the
 * token in the Authorization, sign, t and nonce headers (official JavaScript and Python examples).
 *
 * The API allows 10 000 calls a day: the device list is kept 6 hours, each sensor's status 4½
 * minutes (the app polls every 5 minutes, the dehumidifier rule reads the same cache), and the
 * server stops calling at 9 000 calls in a day, serving what it has. The readings it fetched in the
 * last 26 hours stay in memory, so the app fills the gaps of the hours it was closed.
 *
 * The status carries no measurement time and the cloud keeps serving the last values of a sensor
 * that went quiet: a reading counts from the last time its values CHANGED (`changedAt`), so the
 * dehumidifier rule sees a frozen sensor as silent; an offline answer (no values) is cached as such
 * for the same 4½ minutes. The credentials are read from the keyring once, then kept in memory
 * until they are saved again or forgotten.
 */

export interface SwitchbotCredentials {
	token: string;
	secret: string;
}

export type SwitchbotFailure = 'no-credentials' | 'auth' | 'quota' | 'down';

export class SwitchbotError extends Error {
	readonly code: SwitchbotFailure;
	constructor(code: SwitchbotFailure, message: string) {
		super(message);
		this.code = code;
	}
}

const API = 'https://api.switch-bot.com/v1.1';
const TIMEOUT_MS = 15_000;
const DEVICES_TTL_MS = 6 * 3_600_000;
export const STATUS_TTL_MS = 270_000;
const DAILY_CAP = 9000;
const space = () => process.env.BUDGET_DB_NOM ?? 'principale';
const entry = () => ({ secret: 'switchbot', espace: space() });

/** Headers of a signed call (pure, for the tests). */
export function switchbotHeaders(c: SwitchbotCredentials, t: number, nonce: string): Record<string, string> {
	const sign = createHmac('sha256', c.secret).update(`${c.token}${t}${nonce}`, 'utf8').digest('base64');
	return { authorization: c.token, sign, t: String(t), nonce, 'content-type': 'application/json; charset=utf8' };
}

export function isValidSwitchbot(c: unknown): c is SwitchbotCredentials {
	if (!c || typeof c !== 'object') return false;
	const { token, secret } = c as Record<string, unknown>;
	return typeof token === 'string' && /^[A-Za-z0-9]{16,256}$/.test(token.trim()) && typeof secret === 'string' && /^[A-Za-z0-9]{8,256}$/.test(secret.trim());
}

/** Credentials read from the keyring (undefined: not read yet). */
let credentials: SwitchbotCredentials | null | undefined;

export async function readSwitchbot(): Promise<SwitchbotCredentials | null> {
	if (credentials !== undefined) return credentials;
	const raw = await readSecret(entry());
	let value: SwitchbotCredentials | null = null;
	try {
		const v: unknown = raw ? JSON.parse(raw) : null;
		value = isValidSwitchbot(v) ? v : null;
	} catch {
		value = null;
	}
	credentials = value;
	return value;
}

export async function saveSwitchbot(c: SwitchbotCredentials): Promise<void> {
	const clean = { token: c.token.trim(), secret: c.secret.trim() };
	credentials = undefined;
	await writeSecret('Budget FinTech — SwitchBot (jeton et secret)', entry(), JSON.stringify(clean));
	credentials = clean;
	clearSwitchbotCache();
}

export async function forgetSwitchbot(): Promise<void> {
	clearSwitchbotCache();
	credentials = undefined;
	await deleteSecret(entry());
	credentials = null;
}

/** A sensor's cached answer: its reading (null when offline), when it was asked, and since when its values are the same. */
export interface CachedStatus {
	reading: ClimateReading | null;
	polledAt: number;
	changedAt: number;
}

let devices: { list: SwitchbotDevice[]; at: number } | null = null;
const statuses = new Map<string, CachedStatus>();
/** Last reading with values of each sensor, for the page while it is offline. */
const lastGood = new Map<string, ClimateReading>();
let recent: RecentClimate = {};
let budget = { day: '', calls: 0 };

/** Forgets every cached answer (new or forgotten account). */
export function clearSwitchbotCache(): void {
	devices = null;
	statuses.clear();
	lastGood.clear();
	recent = {};
}

/**
 * Cache entry of a fresh answer (pure, for the tests): `changedAt` moves only when temperature or
 * humidity differ from the previous values; an offline answer keeps the previous `changedAt`.
 */
export function nextStatus(before: CachedStatus | undefined, previous: ClimateReading | undefined, reading: ClimateReading | null, now: number): CachedStatus {
	if (!reading) return { reading: null, polledAt: now, changedAt: before?.changedAt ?? 0 };
	const same = !!previous && previous.temperature === reading.temperature && previous.humidity === reading.humidity;
	return { reading, polledAt: now, changedAt: same ? (before?.changedAt ?? previous.at) : now };
}

/** Calls made today (UTC day, as the API counts). */
export const switchbotCallsToday = (now = Date.now()): number => (budget.day === new Date(now).toISOString().slice(0, 10) ? budget.calls : 0);

async function call(c: SwitchbotCredentials, path: string, now = Date.now()): Promise<unknown> {
	const day = new Date(now).toISOString().slice(0, 10);
	if (budget.day !== day) budget = { day, calls: 0 };
	if (budget.calls >= DAILY_CAP) throw new SwitchbotError('quota', `Limite du jour atteinte (${DAILY_CAP} appels SwitchBot) : reprise demain.`);
	budget.calls++;
	let res: Response;
	try {
		res = await fetch(`${API}${path}`, { headers: switchbotHeaders(c, now, randomUUID()), signal: AbortSignal.timeout(TIMEOUT_MS) });
	} catch {
		throw new SwitchbotError('down', 'API SwitchBot injoignable.');
	}
	if (res.status === 401 || res.status === 403) throw new SwitchbotError('auth', 'SwitchBot refuse le jeton ou le secret (ou la limite du jour est dépassée).');
	if (!res.ok) throw new SwitchbotError('down', `API SwitchBot en erreur (HTTP ${res.status}).`);
	return res.json().catch(() => {
		throw new SwitchbotError('down', 'Réponse SwitchBot illisible.');
	});
}

/** Climate devices of the account (cached 6 hours; `fresh` asks again). */
export async function switchbotDevices(c: SwitchbotCredentials, fresh = false, now = Date.now()): Promise<SwitchbotDevice[]> {
	if (!fresh && devices && now - devices.at < DEVICES_TTL_MS) return devices.list;
	const body = await call(c, '/devices', now);
	const failure = switchbotFailure(body);
	if (failure) throw new SwitchbotError('down', `SwitchBot : ${failure}.`);
	devices = { list: parseDeviceList(body), at: now };
	return devices.list;
}

/** Latest answer of a sensor, from the cache when younger than STATUS_TTL_MS (an offline answer included). */
export async function sensorStatus(c: SwitchbotCredentials, id: string, now = Date.now()): Promise<CachedStatus> {
	const cached = statuses.get(id);
	if (cached && now - cached.polledAt < STATUS_TTL_MS) return cached;
	const reading = parseStatus(id, await call(c, `/devices/${encodeURIComponent(id)}/status`, now), now);
	const next = nextStatus(cached, lastGood.get(id), reading, now);
	statuses.set(id, next);
	if (reading) {
		lastGood.set(id, reading);
		recent = addPoints(recent, { [id]: [toPoint(reading)] }, now);
	}
	return next;
}

/**
 * Humidity of one sensor for the dehumidifier rule (cache shared with the app's polls), dated from
 * the last change of its values; null while the sensor is offline.
 */
export async function sensorHumidity(id: string, now = Date.now()): Promise<{ humidity: number; at: number } | null> {
	const c = await readSwitchbot();
	if (!c) throw new SwitchbotError('no-credentials', 'SwitchBot non connecté.');
	const s = await sensorStatus(c, id, now);
	return s.reading && s.reading.humidity !== null ? { humidity: s.reading.humidity, at: s.changedAt } : null;
}

type Climate = { sensors: ClimateSensor[]; recent: RecentClimate; calls: number };
/** Poll in flight: a second tab asking meanwhile shares it. */
let polling: Promise<Climate> | null = null;

/** Every climate sensor with its latest reading, and the readings of the last 26 hours (one poll at a time). */
export function switchbotClimate(now = Date.now()): Promise<Climate> {
	polling ??= pollClimate(now).finally(() => (polling = null));
	return polling;
}

async function pollClimate(now: number): Promise<Climate> {
	const c = await readSwitchbot();
	if (!c) throw new SwitchbotError('no-credentials', 'SwitchBot non connecté.');
	const list = await switchbotDevices(c, false, now);
	const sensors: ClimateSensor[] = [];
	for (const d of list) {
		try {
			await sensorStatus(c, d.id, now);
		} catch (e) {
			if (e instanceof SwitchbotError && (e.code === 'auth' || e.code === 'quota')) throw e;
		}
		const r = lastGood.get(d.id) ?? null;
		sensors.push({ ...d, outdoor: isOutdoorType(d.type), temperature: r?.temperature ?? null, humidity: r?.humidity ?? null, battery: r?.battery ?? null, at: r?.at ?? 0 });
	}
	return { sensors, recent, calls: switchbotCallsToday(now) };
}
