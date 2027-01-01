import { createHash } from 'node:crypto';
import { deleteSecret, readSecret, writeSecret } from './trousseau.ts';
import { CURVE_WINDOW_DAYS, addDays, fetchWindows, isIsoDay, mergeCurve, mergeReadings, parseCurve, parseDaily, prmsOfToken, daysBetween, type Reading } from '../src/lib/linky.ts';

/**
 * Linky readings through Conso API (conso.boris.sh), SERVER side: the token lives in the system
 * keyring and never goes back to the browser. Only daily consumption is read, one call per year of
 * history at most, one after the other, with a User-Agent naming the app as Conso API asks. Answers
 * are shared for two hours, so a reload or a second tab never calls again. A 404 on a window ending
 * in the last three days means Enedis has not published those days yet (yesterday before its
 * morning publication): no readings, not an error; an older 404 stays an error (unknown meter…).
 */

const keyringEntry = () => ({ secret: 'conso-api', espace: process.env.BUDGET_DB_NOM ?? 'principale' });
const BASE = 'https://conso.boris.sh/api/';
const API = `${BASE}consommation_quotidienne`;
const USER_AGENT = 'budget-fintech/1.0 (application personnelle locale, un appel par jour)';
const TIMEOUT_MS = 30_000;
const MAX_SPAN_DAYS = 3 * 366;

const todayLocal = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export type ConsoFailure = 'token' | 'enedis' | 'request';

export class ConsoError extends Error {
	readonly code: ConsoFailure;
	constructor(code: ConsoFailure, message: string) {
		super(message);
		this.code = code;
	}
}

export async function readLinkyToken(): Promise<string | null> {
	const raw = await readSecret(keyringEntry());
	return raw && prmsOfToken(raw).length ? raw : null;
}

export async function saveLinkyToken(token: string): Promise<void> {
	await writeSecret('Budget FinTech — jeton Conso API (compteur Linky)', keyringEntry(), token.trim());
}

export const deleteLinkyToken = (): Promise<void> => deleteSecret(keyringEntry());

/** A requested range: two ISO days, end after start, at most three years. */
export function validRange(start: unknown, end: unknown): { start: string; end: string } | null {
	if (!isIsoDay(start) || !isIsoDay(end)) return null;
	const span = daysBetween(start, end);
	return span > 0 && span <= MAX_SPAN_DAYS ? { start, end } : null;
}

async function fetchWindow(token: string, prm: string, start: string, end: string): Promise<Reading[]> {
	const body = await fetchBody(API, token, prm, start, end, end >= addDays(todayLocal(), -3));
	return body === null ? [] : parseDaily(body);
}

/**
 * One Conso API call: the JSON body, or null for « no measure » (a 404 when `emptyOn404`); token,
 * Enedis and request failures as ConsoError.
 */
async function fetchBody(url: string, token: string, prm: string, start: string, end: string, emptyOn404: boolean): Promise<unknown> {
	const params = new URLSearchParams({ pointId: prm, dateDebut: start, dateFin: end });
	const res = await fetch(`${url}?${params}`, {
		headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'user-agent': USER_AGENT },
		signal: AbortSignal.timeout(TIMEOUT_MS)
	});
	if (res.status === 401 || res.status === 403) throw new ConsoError('token', 'Jeton Conso API refusé (expiré ou sans accès à ce compteur) : renouvelle ton accord sur conso.boris.sh.');
	if (res.status === 404 && emptyOn404) return null;
	if (res.status >= 500) throw new ConsoError('enedis', `Enedis ou Conso API indisponible pour le moment (HTTP ${res.status}) : réessaie plus tard.`);
	if (!res.ok) {
		const body = (await res.json().catch(() => null)) as { message?: unknown } | null;
		throw new ConsoError('request', `Conso API a refusé la demande (HTTP ${res.status})${typeof body?.message === 'string' ? ` : ${body.message.slice(0, 200)}` : ''}.`);
	}
	return res.json();
}

/** Answers kept two hours (the reading of yesterday lands around 8 h): key = token fingerprint, meter, range. */
const CACHE_MS = 2 * 60 * 60_000;
const cache = new Map<string, { at: number; answer: Promise<{ prm: string; readings: Reading[] }> }>();
let queue: Promise<unknown> = Promise.resolve();

/**
 * Readings of every window, newest first: when an older window is refused (a contract younger than
 * the range asked for), the newer ones already read are kept.
 */
async function fetchRange(token: string, prm: string, start: string, end: string): Promise<Reading[]> {
	let readings: Reading[] = [];
	for (const [from, to] of fetchWindows(start, end).reverse()) {
		try {
			readings = mergeReadings(readings, await fetchWindow(token, prm, from, to));
		} catch (e) {
			if (e instanceof ConsoError && e.code === 'request' && readings.length) break;
			throw e;
		}
	}
	return readings;
}

/**
 * Daily readings of [start, end[ for the token's meter, one call at a time. The same token and range
 * asked again within two hours (another tab, a reload) shares the answer; `fresh` always calls (token
 * test).
 */
export function dailyConsumption(token: string, start: string, end: string, fresh = false, now = Date.now()): Promise<{ prm: string; readings: Reading[] }> {
	const prm = prmsOfToken(token)[0];
	if (!prm) return Promise.reject(new ConsoError('token', 'Jeton Conso API illisible : colle-le à nouveau.'));
	for (const [k, v] of cache) if (now - v.at >= CACHE_MS) cache.delete(k);
	const key = `${createHash('sha256').update(token).digest('hex').slice(0, 16)}|${prm}|${start}|${end}`;
	const hit = cache.get(key);
	if (hit && !fresh) return hit.answer;
	const answer = queue.then(async () => ({ prm, readings: await fetchRange(token, prm, start, end) }));
	queue = answer.catch(() => undefined);
	cache.set(key, { at: now, answer });
	answer.catch(() => {
		if (cache.get(key)?.answer === answer) cache.delete(key);
	});
	return answer;
}

const curveCache = new Map<string, { at: number; answer: Promise<{ prm: string; days: Record<string, number[]> }> }>();

/**
 * Half-hour load curve of [start, end[ for the token's meter, CURVE_WINDOW_DAYS per call, newest
 * first, one call at a time. A 404 is « no curve for those days » (collection not on yet, days
 * before it was turned on): empty days, not an error; a refused older window (400, before the
 * consent) ends the walk and keeps the newer days. Shared for two hours like the daily readings.
 */
export function loadCurve(token: string, start: string, end: string, fresh = false, now = Date.now()): Promise<{ prm: string; days: Record<string, number[]> }> {
	const prm = prmsOfToken(token)[0];
	if (!prm) return Promise.reject(new ConsoError('token', 'Jeton Conso API illisible : colle-le à nouveau.'));
	for (const [k, v] of curveCache) if (now - v.at >= CACHE_MS) curveCache.delete(k);
	const key = `${createHash('sha256').update(token).digest('hex').slice(0, 16)}|${prm}|${start}|${end}`;
	const hit = curveCache.get(key);
	if (hit && !fresh) return hit.answer;
	const answer = queue.then(async () => {
		let days: Record<string, number[]> = {};
		for (const [from, to] of fetchWindows(start, end, CURVE_WINDOW_DAYS).reverse()) {
			let body: unknown;
			try {
				body = await fetchBody(`${BASE}courbe_de_charge_consommation`, token, prm, from, to, true);
			} catch (e) {
				if (e instanceof ConsoError && e.code === 'request') break;
				throw e;
			}
			if (body !== null) days = mergeCurve(days, parseCurve(body));
		}
		return { prm, days };
	});
	queue = answer.catch(() => undefined);
	curveCache.set(key, { at: now, answer });
	answer.catch(() => {
		if (curveCache.get(key)?.answer === answer) curveCache.delete(key);
	});
	return answer;
}
