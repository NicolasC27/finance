import { deleteSecret, readSecret, writeSecret } from './trousseau.ts';
import { createHash } from 'node:crypto';
import { grdfMeters, parseGrdfReleves, type GasReading } from '../src/lib/gazpar.ts';
import { addDays, mergeReadings } from '../src/lib/linky.ts';
import { validRange } from './linky.ts';

/**
 * Gazpar daily readings through the GRDF customer area, SERVER side: GRDF has no API for households,
 * so the server signs in like the browser does (start page stateToken, exchanged for a stateHandle by
 * the Okta introspect call, identify with the e-mail, answer the password challenge, follow the
 * success link) and reads
 * `/api/e-conso/pce` then `/api/e-conso/pce/consommation/informatives`. E-mail and password live in
 * the system keyring and never go back to the browser. GRDF changes this flow from time to time:
 * the failure then says so and points to the Excel export import. One sign-in per sync, windows of
 * a year at most, answers of the same range shared for two hours.
 */

export interface GrdfCredentials {
	email: string;
	password: string;
}

export type GrdfFailure = 'credentials' | 'changed' | 'down';

export class GrdfError extends Error {
	readonly code: GrdfFailure;
	constructor(code: GrdfFailure, message: string) {
		super(message);
		this.code = code;
	}
}

const keyringEntry = () => ({ secret: 'grdf', espace: process.env.BUDGET_DB_NOM ?? 'principale' });
const START_URL = 'https://monespace.grdf.fr/';
const INTROSPECT_URL = 'https://connexion.grdf.fr/idp/idx/introspect';
const IDENTIFY_URL = 'https://connexion.grdf.fr/idp/idx/identify';
const ANSWER_URL = 'https://connexion.grdf.fr/idp/idx/challenge/answer';
const API = 'https://monespace.grdf.fr/api';
const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const TIMEOUT_MS = 30_000;
const changed = (step: string) => new GrdfError('changed', `La connexion à GRDF a changé (étape : ${step}) : importe l’export Excel de monespace.grdf.fr en attendant une mise à jour.`);

export function areValidCredentials(c: unknown): c is GrdfCredentials {
	if (!c || typeof c !== 'object') return false;
	const { email, password } = c as Record<string, unknown>;
	return typeof email === 'string' && /^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email.trim()) && typeof password === 'string' && password.length >= 1 && password.length <= 200;
}

export async function readGrdfCredentials(): Promise<GrdfCredentials | null> {
	const raw = await readSecret(keyringEntry());
	if (!raw) return null;
	try {
		const c: unknown = JSON.parse(raw);
		return areValidCredentials(c) ? { email: c.email.trim(), password: c.password } : null;
	} catch {
		return null;
	}
}

export async function saveGrdfCredentials(c: GrdfCredentials): Promise<void> {
	await writeSecret('Budget FinTech — compte GRDF (compteur Gazpar)', keyringEntry(), JSON.stringify({ email: c.email.trim(), password: c.password }));
}

export const deleteGrdfCredentials = (): Promise<void> => deleteSecret(keyringEntry());

/**
 * A browser-like session: cookies kept per host (host-only) or per domain (Domain=…), dropped when
 * expired or cleared, sent back only to matching *.grdf.fr hosts; redirects followed by hand and
 * never outside grdf.fr.
 */
class Session {
	private jar = new Map<string, { value: string; domain: string; hostOnly: boolean }>();

	set(name: string, value: string, host: string) {
		this.jar.set(`${host}|${name}`, { value, domain: host, hostOnly: true });
	}

	private store(line: string, host: string) {
		const [pair, ...attrs] = line.split(';');
		const eq = pair!.indexOf('=');
		if (eq <= 0) return;
		const name = pair!.slice(0, eq).trim();
		const value = pair!.slice(eq + 1).trim();
		let domain = host;
		let hostOnly = true;
		let maxAge: number | null = null;
		let expires: number | null = null;
		for (const a of attrs) {
			const [k, v = ''] = a.split('=').map((x) => x.trim());
			const key = k!.toLowerCase();
			if (key === 'domain' && v) {
				const d = v.replace(/^\./, '').toLowerCase();
				if (host !== d && !host.endsWith(`.${d}`)) return;
				domain = d;
				hostOnly = false;
			} else if (key === 'max-age') maxAge = Number(v);
			else if (key === 'expires') expires = Date.parse(v);
		}
		const expired = maxAge !== null ? !(maxAge > 0) : expires !== null && expires < Date.now();
		if (expired) this.jar.delete(`${domain}|${name}`);
		else this.jar.set(`${domain}|${name}`, { value, domain, hostOnly });
	}

	private cookieFor(host: string): string {
		return [...this.jar]
			.filter(([, c]) => (c.hostOnly ? host === c.domain : host === c.domain || host.endsWith(`.${c.domain}`)))
			.map(([k, c]) => `${k.slice(k.indexOf('|') + 1)}=${c.value}`)
			.join('; ');
	}

	async fetch(url: string, init: RequestInit = {}): Promise<Response> {
		let current = url;
		let method = init.method ?? 'GET';
		let body = init.body;
		for (let hop = 0; hop < 12; hop++) {
			const host = new URL(current).hostname;
			const headers = new Headers(init.headers);
			headers.set('user-agent', USER_AGENT);
			const cookie = this.cookieFor(host);
			if (cookie) headers.set('cookie', cookie);
			let res: Response;
			try {
				res = await fetch(current, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
			} catch {
				throw new GrdfError('down', 'GRDF ne répond pas : réessaie plus tard.');
			}
			for (const line of res.headers.getSetCookie()) this.store(line, host);
			const location = res.headers.get('location');
			if (res.status >= 300 && res.status < 400 && location) {
				current = new URL(location, current).toString();
				if (!/^https:\/\/([a-z0-9-]+\.)*grdf\.fr\//.test(current)) throw changed('redirection hors de grdf.fr');
				method = 'GET';
				body = undefined;
				continue;
			}
			return res;
		}
		throw changed('trop de redirections');
	}
}

const OKTA_HEADERS = { accept: 'application/json; okta-version=1.0.0', 'content-type': 'application/json' };
const ION_HEADERS = { accept: 'application/ion+json; okta-version=1.0.0', 'content-type': 'application/ion+json; okta-version=1.0.0' };

/** Signs in to the customer area; the session then reads the API. */
export async function grdfLogin(c: GrdfCredentials): Promise<Session> {
	const s = new Session();
	const start = await s.fetch(START_URL);
	if (start.status >= 500) throw new GrdfError('down', `GRDF indisponible (HTTP ${start.status}) : réessaie plus tard.`);
	const token = /"stateToken"\s*:\s*"([^"]+)"/.exec(await start.text())?.[1]?.replace(/\\x2D/g, '-');
	if (!token) throw changed('page de connexion');
	const introspect = await s.fetch(INTROSPECT_URL, { method: 'POST', headers: ION_HEADERS, body: JSON.stringify({ stateToken: token }) });
	if (introspect.status >= 500) throw new GrdfError('down', `GRDF indisponible (HTTP ${introspect.status}) : réessaie plus tard.`);
	const first = ((await introspect.json().catch(() => null)) as { stateHandle?: unknown } | null)?.stateHandle;
	if (typeof first !== 'string') throw changed('jeton de session');
	s.set('ln', encodeURIComponent(c.email), 'connexion.grdf.fr');
	const identify = await s.fetch(IDENTIFY_URL, { method: 'POST', headers: OKTA_HEADERS, body: JSON.stringify({ identifier: c.email, stateHandle: first }) });
	if (identify.status >= 500) throw new GrdfError('down', `GRDF indisponible (HTTP ${identify.status}) : réessaie plus tard.`);
	const handle = ((await identify.json().catch(() => null)) as { stateHandle?: unknown } | null)?.stateHandle;
	if (identify.status === 401 || identify.status === 403) throw new GrdfError('credentials', 'E-mail GRDF refusé : vérifie-le sur monespace.grdf.fr.');
	if (typeof handle !== 'string') throw changed('identification');
	const answer = await s.fetch(ANSWER_URL, { method: 'POST', headers: OKTA_HEADERS, body: JSON.stringify({ credentials: { passcode: c.password }, stateHandle: handle }) });
	if (answer.status >= 500) throw new GrdfError('down', `GRDF indisponible (HTTP ${answer.status}) : réessaie plus tard.`);
	if (answer.status >= 400) throw new GrdfError('credentials', 'Identifiants GRDF refusés : vérifie l’e-mail et le mot de passe de monespace.grdf.fr.');
	const success = ((await answer.json().catch(() => null)) as { success?: { href?: unknown } } | null)?.success?.href;
	if (typeof success !== 'string' || !/^https:\/\/([a-z0-9-]+\.)*grdf\.fr\//.test(success)) throw changed('mot de passe accepté, lien de retour absent');
	const landed = await s.fetch(success);
	if (landed.status >= 400) throw changed('retour sur monespace');
	return s;
}

/** Tries of an API read: GRDF often answers an HTML page, a 5xx or nothing before the data (PyGazpar retries too). */
const API_TRIES = 5;
let retryDelayMs = 3_000;

/** Delay between two tries of an API read (tests set 0). */
export function setGrdfRetryDelay(ms: number): void {
	retryDelayMs = ms;
}

async function getJson(s: Session, path: string, params: URLSearchParams): Promise<unknown> {
	let last = '';
	for (let attempt = 1; attempt <= API_TRIES; attempt++) {
		if (attempt > 1) await new Promise((r) => setTimeout(r, retryDelayMs));
		let res: Response;
		try {
			res = await s.fetch(`${API}${path}?${params}`, { headers: { accept: 'application/json' } });
		} catch (e) {
			last = 'pas de réponse';
			if (attempt === API_TRIES) throw e;
			continue;
		}
		const type = res.headers.get('content-type') ?? '';
		if (res.ok && type.includes('json')) return res.json();
		await res.body?.cancel();
		last = `HTTP ${res.status}, ${type.split(';')[0] || 'sans type'}`;
		if (res.status === 401 || res.status === 403) throw changed(`lecture ${path} refusée (${last})`);
		if (res.status < 500 && !type.includes('html')) break;
	}
	if (last.startsWith('HTTP 5')) throw new GrdfError('down', `GRDF indisponible (${last}) : réessaie plus tard.`);
	throw changed(`lecture ${path}, ${last}`);
}

const cache = new Map<string, { at: number; answer: Promise<{ pce: string; readings: GasReading[] }> }>();
const CACHE_MS = 2 * 60 * 60_000;

/** A gas range: two ISO days, end on or after start (GRDF dates are inclusive), three years at most. */
export function validGasRange(start: unknown, end: unknown): { start: string; end: string } | null {
	const r = typeof end === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(end) ? validRange(start, addDays(end, 1)) : null;
	return r ? { start: r.start, end: end as string } : null;
}

/** Forgets every cached answer (credentials changed or forgotten). */
export function clearGrdfCache(): void {
	cache.clear();
}

/**
 * Daily readings of [start, end] (inclusive) of the first meter of the account. The same account
 * (e-mail and password fingerprint) and range asked again within two hours shares the answer;
 * `fresh` always signs in (credential test).
 */
export function grdfDaily(c: GrdfCredentials, start: string, end: string, now = Date.now(), fresh = false): Promise<{ pce: string; readings: GasReading[] }> {
	for (const [k, v] of cache) if (now - v.at >= CACHE_MS) cache.delete(k);
	const key = `${createHash('sha256').update(`${c.email}\n${c.password}`).digest('hex').slice(0, 16)}|${start}|${end}`;
	const hit = cache.get(key);
	if (hit && !fresh) return hit.answer;
	const answer = (async () => {
		const s = await grdfLogin(c);
		const pce = grdfMeters(await getJson(s, '/e-conso/pce', new URLSearchParams({ details: 'false' })))[0];
		if (!pce) throw new GrdfError('changed', 'Aucun compteur Gazpar sur ce compte GRDF.');
		let readings: GasReading[] = [];
		for (let from = start; from <= end; from = addDays(from, 365)) {
			const to = addDays(from, 364) < end ? addDays(from, 364) : end;
			const body = await getJson(s, '/e-conso/pce/consommation/informatives', new URLSearchParams({ dateDebut: from, dateFin: to, 'pceList[]': pce }));
			readings = mergeReadings(readings, parseGrdfReleves(body, pce));
		}
		return { pce, readings };
	})();
	cache.set(key, { at: now, answer });
	answer.catch(() => {
		if (cache.get(key)?.answer === answer) cache.delete(key);
	});
	return answer;
}
