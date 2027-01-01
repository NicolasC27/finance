import { randomBytes } from 'node:crypto';
import { deleteSecret, readSecret, writeSecret } from './trousseau.ts';
import { PROCESS_ACTION, parseDevices, type MieleAction, type MieleDevice } from '../src/lib/miele.ts';

/**
 * Miele 3rd Party API, SERVER side: the developer client (id and secret from developer.miele.com)
 * and the account tokens live in the system keyring and never go back to the browser. Sign-in is
 * the OAuth2 authorization code flow of the Miele identity provider: the app asks for a sign-in
 * address carrying a one-time state (ten minutes), Miele sends the browser back to the local
 * callback with a code, exchanged here for an access token (refreshed when it runs out).
 */

export interface MieleClient {
	clientId: string;
	clientSecret: string;
}

interface MieleTokens {
	access: string;
	refresh?: string;
	/** Expiry of the access token (ms since the epoch). */
	expiresAt: number;
}

export type MieleFailure = 'no-client' | 'no-account' | 'auth' | 'down' | 'request';

export class MieleError extends Error {
	readonly code: MieleFailure;
	constructor(code: MieleFailure, message: string) {
		super(message);
		this.code = code;
	}
}

const AUTH_URL = 'https://auth.domestic.miele-iot.com/partner/realms/mcs/protocol/openid-connect/auth';
const TOKEN_URL = 'https://auth.domestic.miele-iot.com/partner/realms/mcs/protocol/openid-connect/token';
const API = 'https://api.mcs3.miele.com/v1';
const SCOPE = 'openid mcs_thirdparty_read mcs_thirdparty_write';
const STATE_TTL_MS = 10 * 60_000;
const TIMEOUT_MS = 20_000;
const space = () => process.env.BUDGET_DB_NOM ?? 'principale';
const clientEntry = () => ({ secret: 'miele-client', espace: space() });
const tokenEntry = () => ({ secret: 'miele-token', espace: space() });

/** States handed out with a sign-in address, used once. */
const states = new Map<string, { redirectUri: string; at: number }>();

export function isValidClient(c: unknown): c is MieleClient {
	if (!c || typeof c !== 'object') return false;
	const { clientId, clientSecret } = c as Record<string, unknown>;
	return typeof clientId === 'string' && /^[A-Za-z0-9-]{8,80}$/.test(clientId.trim()) && typeof clientSecret === 'string' && /^\S{8,200}$/.test(clientSecret.trim());
}

async function readJsonSecret<T>(entry: Record<string, string>, valid: (x: unknown) => x is T): Promise<T | null> {
	const raw = await readSecret(entry);
	if (!raw) return null;
	try {
		const v: unknown = JSON.parse(raw);
		return valid(v) ? v : null;
	} catch {
		return null;
	}
}

const isTokens = (x: unknown): x is MieleTokens => !!x && typeof x === 'object' && typeof (x as MieleTokens).access === 'string' && typeof (x as MieleTokens).expiresAt === 'number';

export const readMieleClient = (): Promise<MieleClient | null> => readJsonSecret(clientEntry(), isValidClient);

/** Whether an account is signed in (tokens stored). */
export const hasMieleAccount = async (): Promise<boolean> => (await readJsonSecret(tokenEntry(), isTokens)) !== null;

export async function saveMieleClient(c: MieleClient): Promise<void> {
	await writeSecret('Budget FinTech — client développeur Miele', clientEntry(), JSON.stringify({ clientId: c.clientId.trim(), clientSecret: c.clientSecret.trim() }));
	await deleteSecret(tokenEntry());
}

/** Forgets the account tokens and the developer client. */
export async function forgetMiele(): Promise<void> {
	await deleteSecret(tokenEntry());
	await deleteSecret(clientEntry());
}

/** Sign-in address of the Miele identity provider, with a fresh one-time state. */
export async function mieleLoginUrl(redirectUri: string, now = Date.now()): Promise<string> {
	const client = await readMieleClient();
	if (!client) throw new MieleError('no-client', 'Colle d’abord l’identifiant et le secret de ton client développeur Miele.');
	for (const [k, v] of states) if (now - v.at > STATE_TTL_MS) states.delete(k);
	const state = randomBytes(24).toString('base64url');
	states.set(state, { redirectUri, at: now });
	const q = new URLSearchParams({ client_id: client.clientId, response_type: 'code', redirect_uri: redirectUri, scope: SCOPE, state });
	return `${AUTH_URL}?${q.toString().replace(/\+/g, "%20")}`;
}

/** Callback of the sign-in: checks the state (once, ten minutes) and stores the tokens of the code. */
export async function finishMieleLogin(state: string, code: string, now = Date.now()): Promise<void> {
	const asked = states.get(state);
	states.delete(state);
	if (!asked || now - asked.at > STATE_TTL_MS) throw new MieleError('auth', 'Connexion Miele expirée ou inconnue : relance-la depuis l’app.');
	const client = await readMieleClient();
	if (!client) throw new MieleError('no-client', 'Client développeur Miele introuvable dans le trousseau.');
	await storeTokens(await tokenCall({ grant_type: 'authorization_code', code, redirect_uri: asked.redirectUri, client_id: client.clientId, client_secret: client.clientSecret }), now);
}

async function tokenCall(params: Record<string, string>): Promise<Record<string, unknown>> {
	let res: Response;
	try {
		res = await fetch(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams(params), signal: AbortSignal.timeout(TIMEOUT_MS) });
	} catch {
		throw new MieleError('down', 'Serveur de connexion Miele injoignable.');
	}
	const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
	if (!res.ok || typeof body.access_token !== 'string') {
		const why = typeof body.error_description === 'string' ? body.error_description : typeof body.error === 'string' ? body.error : `HTTP ${res.status}`;
		throw new MieleError(res.status >= 500 ? 'down' : 'auth', `Miele refuse la connexion (${why}).`);
	}
	return body;
}

async function storeTokens(body: Record<string, unknown>, now: number, previousRefresh?: string): Promise<MieleTokens> {
	const expiresIn = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : 3600;
	const refresh = typeof body.refresh_token === 'string' ? body.refresh_token : previousRefresh;
	const tokens: MieleTokens = { access: body.access_token as string, ...(refresh ? { refresh } : {}), expiresAt: now + expiresIn * 1000 };
	await writeSecret('Budget FinTech — compte Miele (jetons)', tokenEntry(), JSON.stringify(tokens));
	return tokens;
}

/** Refresh in flight: calls arriving meanwhile share it (a refresh token is used once). */
let refreshing: Promise<string> | null = null;

/** A valid access token, refreshed a minute before it runs out, one refresh at a time. */
async function accessToken(now = Date.now()): Promise<string> {
	if (refreshing) return refreshing;
	const tokens = await readJsonSecret(tokenEntry(), isTokens);
	if (!tokens) throw new MieleError('no-account', 'Aucun compte Miele connecté.');
	if (tokens.expiresAt - 60_000 > now) return tokens.access;
	if (refreshing) return refreshing;
	refreshing = (async () => {
		const latest = await readJsonSecret(tokenEntry(), isTokens);
		if (latest && latest.expiresAt - 60_000 > Date.now()) return latest.access;
		const client = await readMieleClient();
		if (!client || !tokens.refresh) throw new MieleError('auth', 'Connexion Miele expirée : reconnecte ton compte.');
		return (await storeTokens(await tokenCall({ grant_type: 'refresh_token', refresh_token: tokens.refresh, client_id: client.clientId, client_secret: client.clientSecret }), now, tokens.refresh)).access;
	})().finally(() => (refreshing = null));
	return refreshing;
}

async function api(path: string, init: RequestInit = {}, known?: string): Promise<unknown> {
	const token = known ?? (await accessToken());
	let res: Response;
	try {
		res = await fetch(`${API}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) }, signal: AbortSignal.timeout(TIMEOUT_MS) });
	} catch {
		throw new MieleError('down', 'API Miele injoignable.');
	}
	if (res.status === 401 || res.status === 403) throw new MieleError('auth', 'Miele refuse l’accès : reconnecte ton compte.');
	if (!res.ok) throw new MieleError('down', `API Miele en erreur (HTTP ${res.status}).`);
	const text = await res.text();
	return text ? (JSON.parse(text) as unknown) : null;
}

/** Appliances of the account with their state, EcoFeedback and the actions they accept now. */
export async function mieleDevices(): Promise<MieleDevice[]> {
	const token = await accessToken();
	const body = await api('/devices?language=fr', {}, token);
	const ids = body && typeof body === 'object' ? Object.keys(body as Record<string, unknown>) : [];
	const actions: Record<string, unknown> = {};
	await Promise.all(
		ids.map(async (id) => {
			actions[id] = await api(`/devices/${encodeURIComponent(id)}/actions`, {}, token).catch(() => null);
		})
	);
	return parseDevices(body, actions);
}

/** Starts, stops or pauses the running programme (start works only with the remote start switched on at the machine). */
export async function mieleAction(id: string, action: MieleAction): Promise<void> {
	if (!/^[A-Za-z0-9_-]{4,40}$/.test(id) || !Object.hasOwn(PROCESS_ACTION, action)) throw new MieleError('request', 'Action Miele inconnue.');
	await api(`/devices/${encodeURIComponent(id)}/actions`, { method: 'PUT', body: JSON.stringify({ processAction: PROCESS_ACTION[action] }) });
}
