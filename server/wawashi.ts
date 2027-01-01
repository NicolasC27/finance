import { deleteSecret, readSecret, writeSecret } from './trousseau.ts';
import { isValidPin, normalisePhone, parseClaimsPage, parseWithdrawalsPage, tokenExpiry, type Page, type WawashiClaim, type WawashiWithdrawal } from '../src/lib/wawashi.ts';

/**
 * Wawashi benefits account (#264), SERVER side. The server signs in like the mobile app (phone
 * number and 4-digit PIN) and keeps only the session token Wawashi returns, with its expiry, in
 * the system keyring; the PIN is never stored. The token lasts about 90 days and cannot be
 * renewed: once it expires or Wawashi refuses it, it is forgotten and the account must be
 * connected again. A read brings every claim and every refund transfer (never the IBAN).
 */

export type WawashiFailure = 'credentials' | 'expired' | 'changed' | 'down';

export class WawashiError extends Error {
	readonly code: WawashiFailure;
	constructor(code: WawashiFailure, message: string) {
		super(message);
		this.code = code;
	}
}

const API = 'https://mobile-apis.wiboost.io/api/';
const TIMEOUT_MS = 30_000;
const PAGE_SIZE = 50;
const MAX_PAGES = 40;

const keyringEntry = () => ({ secret: 'wawashi', espace: process.env.BUDGET_DB_NOM ?? 'principale' });
const changed = (step: string) => new WawashiError('changed', `Wawashi a changé (étape : ${step}) : réessaie plus tard ou reconnecte le compte.`);
const down = () => new WawashiError('down', 'Wawashi ne répond pas : réessaie plus tard.');
const expired = () => new WawashiError('expired', 'Session Wawashi expirée : reconnecte le compte (téléphone et code).');

export interface WawashiLogin {
	phone: string;
	pin: string;
}

export function isValidLogin(c: unknown): c is WawashiLogin {
	if (!c || typeof c !== 'object') return false;
	const { phone, pin } = c as Record<string, unknown>;
	return typeof phone === 'string' && normalisePhone(phone) !== null && isValidPin(pin);
}

interface Session {
	token: string;
	exp: number | null;
}

async function readSession(): Promise<Session | null> {
	const raw = await readSecret(keyringEntry());
	if (!raw) return null;
	try {
		const v: unknown = JSON.parse(raw);
		const s = v && typeof v === 'object' ? (v as { token?: unknown; exp?: unknown }) : {};
		return typeof s.token === 'string' && s.token ? { token: s.token, exp: typeof s.exp === 'number' ? s.exp : null } : null;
	} catch {
		return null;
	}
}

export async function hasWawashiAccount(): Promise<boolean> {
	const s = await readSession().catch(() => null);
	return !!s && (s.exp === null || s.exp > Date.now());
}

export const deleteWawashiAccount = (): Promise<void> => deleteSecret(keyringEntry());

async function request(path: string, init: RequestInit): Promise<Response> {
	try {
		return await fetch(API + path, { ...init, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json', 'content-type': 'application/json', ...(init.headers as Record<string, string> | undefined) } });
	} catch {
		throw down();
	}
}

/** Signs in with the phone number and the PIN, then keeps the session token (and its expiry) only. */
export async function connectWawashi(c: WawashiLogin): Promise<void> {
	const res = await request('auth/login', { method: 'POST', body: JSON.stringify({ phone: normalisePhone(c.phone), pinCode: c.pin }) });
	if (res.status >= 500) throw down();
	if (res.status === 429) throw new WawashiError('credentials', 'Trop d’essais : Wawashi bloque la connexion un moment.');
	if (res.status === 400 || res.status === 401 || res.status === 403) throw new WawashiError('credentials', 'Numéro ou code Wawashi refusé.');
	const json = (await res.json().catch(() => null)) as { token?: unknown } | null;
	if (!res.ok || typeof json?.token !== 'string' || !json.token) throw changed(`connexion (HTTP ${res.status})`);
	await writeSecret('Budget FinTech — session Wawashi (jeton)', keyringEntry(), JSON.stringify({ token: json.token, exp: tokenExpiry(json.token) }));
}

/** A refused token is forgotten only if the keyring still holds it: a sign-in made meanwhile stays (#300). */
async function forgetIfUnchanged(token: string): Promise<void> {
	const now = await readSession().catch(() => null);
	if (now?.token === token) await deleteWawashiAccount().catch(() => undefined);
}

async function session(): Promise<string> {
	const s = await readSession();
	if (!s) throw new WawashiError('expired', 'Aucun compte Wawashi enregistré.');
	if (s.exp !== null && s.exp <= Date.now()) {
		await forgetIfUnchanged(s.token);
		throw expired();
	}
	return s.token;
}

async function get(path: string, token: string): Promise<unknown> {
	const res = await request(path, { headers: { authorization: `Bearer ${token}` } });
	if (res.status === 401) {
		await forgetIfUnchanged(token);
		throw expired();
	}
	if (res.status >= 500) throw down();
	if (!res.ok) throw changed(`${path.split('?')[0]} (HTTP ${res.status})`);
	return res.json().catch(() => null);
}

async function allPages<T>(path: (page: number) => string, parse: (body: unknown) => Page<T> | null, step: string, token: string): Promise<T[]> {
	const out: T[] = [];
	for (let page = 1; page <= MAX_PAGES; page++) {
		const parsed = parse(await get(path(page), token));
		if (!parsed) throw changed(step);
		out.push(...parsed.items);
		if (!parsed.items.length || page * PAGE_SIZE >= parsed.total) break;
	}
	return out;
}

export interface WawashiRead {
	claims: WawashiClaim[];
	withdrawals: WawashiWithdrawal[];
}

let running: Promise<WawashiRead> | null = null;

/** Every claim and every refund transfer, one read at a time. */
export function readWawashi(): Promise<WawashiRead> {
	running ??= readNow().finally(() => (running = null));
	return running;
}

async function readNow(): Promise<WawashiRead> {
	const token = await session();
	const claims = await allPages((page) => `expenses?page=${page}&pageSize=${PAGE_SIZE}`, parseClaimsPage, 'dépenses', token);
	const withdrawals = await allPages((page) => `transactions?type=WITHDRAWAL&page=${page}&pageSize=${PAGE_SIZE}`, parseWithdrawalsPage, 'virements', token);
	return { claims, withdrawals };
}
