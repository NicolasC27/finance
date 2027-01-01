import { createHash } from 'node:crypto';
import { deleteSecret, readSecret, writeSecret } from './trousseau.ts';
import { parseOperationsPage, parseWallets, type SwileOperation, type SwileWallet } from '../src/lib/swile.ts';
import { orderFileNames, parseOrdersPage, type SwileOrder } from '../src/lib/swileOrders.ts';

/**
 * Swile account (#258), SERVER side. Swile has no public API for employees: the server signs in
 * like the web app does (OAuth password grant on directory.swile.co, with the 6-digit code Swile
 * e-mails when it asks for one) and keeps only the refresh token, in the system keyring; the
 * password is never stored. Each read swaps the refresh token for a new pair (the new refresh
 * token replaces the old one), then reads the wallets and the operations from the employee API
 * with the web app's request headers (its API key is derived from the web app's bundle, read
 * again when Swile ships a new one).
 */

export type SwileFailure = 'credentials' | 'mfa' | 'code' | 'expired' | 'changed' | 'down';

export class SwileError extends Error {
	readonly code: SwileFailure;
	/** Where the code was sent (masked by Swile), for `mfa`. */
	readonly recipient?: string;
	constructor(code: SwileFailure, message: string, recipient?: string) {
		super(message);
		this.code = code;
		if (recipient) this.recipient = recipient;
	}
}

const AUTH_ORIGIN = 'https://directory.swile.co';
const CLIENT_ID = '533bf5c8dbd05ef18fd01e2bbbab3d7f69e3511dd08402862b5de63b9a238923';
const TEAM_ORIGIN = 'https://team.swile.co';
const BFF_ORIGIN = 'https://employee-bff-api.swile.co';
const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const TIMEOUT_MS = 30_000;
const PAGE_SIZE = 50;
const MAX_PAGES = 60;
/** First read without a start day: about a year of operations. */
export const FIRST_READ_DAYS = 400;

const keyringEntry = () => ({ secret: 'swile', espace: process.env.BUDGET_DB_NOM ?? 'principale' });
const changed = (step: string) => new SwileError('changed', `Swile a changé (étape : ${step}) : la saisie à la main reste possible en attendant une mise à jour.`);
const down = () => new SwileError('down', 'Swile ne répond pas : réessaie plus tard.');

export interface SwileLogin {
	email: string;
	password: string;
	/** 6-digit code e-mailed by Swile, on the second try. */
	code?: string;
}

export function isValidLogin(c: unknown): c is SwileLogin {
	if (!c || typeof c !== 'object') return false;
	const { email, password, code } = c as Record<string, unknown>;
	return typeof email === 'string' && /^\S+@\S+\.\S+$/.test(email.trim()) && email.length <= 200 && typeof password === 'string' && password.length >= 1 && password.length <= 200 && (code === undefined || (typeof code === 'string' && /^\d{6}$/.test(code)));
}

export async function hasSwileAccount(): Promise<boolean> {
	return !!(await readSecret(keyringEntry()).catch(() => null));
}

async function storeRefresh(token: string): Promise<void> {
	await writeSecret('Budget FinTech — session Swile (jeton de renouvellement)', keyringEntry(), JSON.stringify({ refreshToken: token }));
}

export const deleteSwileAccount = (): Promise<void> => deleteSecret(keyringEntry());

async function readRefresh(): Promise<string | null> {
	const raw = await readSecret(keyringEntry());
	if (!raw) return null;
	try {
		const v: unknown = JSON.parse(raw);
		const t = v && typeof v === 'object' ? (v as { refreshToken?: unknown }).refreshToken : undefined;
		return typeof t === 'string' && t ? t : null;
	} catch {
		return null;
	}
}

async function request(url: string, init: RequestInit): Promise<Response> {
	try {
		return await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
	} catch {
		throw down();
	}
}

interface TokenPair {
	access_token: string;
	refresh_token: string;
}

async function tokenCall(body: Record<string, string>): Promise<TokenPair> {
	const res = await request(`${AUTH_ORIGIN}/oauth/token`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': USER_AGENT, origin: AUTH_ORIGIN, referer: `${AUTH_ORIGIN}/signin`, 'x-swile-platform': 'web' },
		body: JSON.stringify({ client_id: CLIENT_ID, ...body })
	});
	if (res.status >= 500) throw down();
	const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
	if (res.ok && typeof json?.access_token === 'string' && typeof json.refresh_token === 'string') return { access_token: json.access_token, refresh_token: json.refresh_token };
	const error = typeof json?.error === 'string' ? json.error : '';
	if (error === 'missing_authentication_code') {
		const recipient = typeof json?.recipient === 'string' ? json.recipient : '';
		throw new SwileError('mfa', `Swile a envoyé un code à 6 chiffres${recipient ? ` à ${recipient}` : ' par e-mail'} : tape-le pour finir la connexion.`, recipient);
	}
	if (error === 'invalid_two_step_verification_code') throw new SwileError('code', 'Code Swile refusé ou expiré : vérifie le dernier e-mail reçu.');
	if (error === 'invalid_grant' || res.status === 401) throw new SwileError(body.grant_type === 'refresh_token' ? 'expired' : 'credentials', body.grant_type === 'refresh_token' ? 'Session Swile expirée : reconnecte le compte.' : 'Adresse ou mot de passe Swile refusé.');
	throw changed(`connexion (HTTP ${res.status})`);
}

/** Signs in (a second time with the e-mailed code when Swile asks for one) and keeps the refresh token. */
export async function connectSwile(c: SwileLogin): Promise<void> {
	const pair = await tokenCall({ grant_type: 'password', username: c.email.trim(), password: c.password, ...(c.code ? { authentication_code: c.code } : {}) });
	await storeRefresh(pair.refresh_token);
}

let tokenQueue: Promise<unknown> = Promise.resolve();

/**
 * A fresh access token; the rotated refresh token replaces the stored one. Calls run one after the
 * other (#300): Swile voids a refresh token used twice, so two parallel refreshes would end the session.
 */
function accessToken(): Promise<string> {
	const next = tokenQueue.then(accessTokenNow, accessTokenNow);
	tokenQueue = next.catch(() => undefined);
	return next;
}

async function accessTokenNow(): Promise<string> {
	const refresh = await readRefresh();
	if (!refresh) throw new SwileError('expired', 'Aucun compte Swile enregistré.');
	let pair: TokenPair;
	try {
		pair = await tokenCall({ grant_type: 'refresh_token', refresh_token: refresh });
	} catch (e) {
		if (e instanceof SwileError && e.code === 'expired' && (await readRefresh().catch(() => null)) === refresh) await deleteSwileAccount().catch(() => undefined);
		throw e;
	}
	if (pair.refresh_token !== refresh) await storeRefresh(pair.refresh_token);
	return pair.access_token;
}

interface WebAppKey {
	key: string;
	version: string;
}

let cachedKey: WebAppKey | null = null;

/** API key of the web app: SHA-1 of « version - web - secret », both read from its current bundle. */
async function webAppKey(fresh = false): Promise<WebAppKey> {
	if (cachedKey && !fresh) return cachedKey;
	const page = await request(`${TEAM_ORIGIN}/wallets`, { headers: { 'user-agent': USER_AGENT, accept: 'text/html' } });
	const html = await page.text();
	const script = /src="((?:https:\/\/team\.swile\.co)?\/assets\/index-[\w-]+\.js)"/.exec(html)?.[1];
	if (!script) throw changed('page de l’application');
	const bundle = await (await request(new URL(script, TEAM_ORIGIN).toString(), { headers: { 'user-agent': USER_AGENT } })).text();
	const secret = /REACT_APP_API_SECRET:"([^"]+)"/.exec(bundle)?.[1];
	if (!secret) throw changed('clé de l’application');
	const version = /REACT_APP_SOURCE_VERSION:"([^"]*)"/.exec(bundle)?.[1] ?? '';
	cachedKey = { key: createHash('sha1').update([version, 'web', secret].join(' - ')).digest('hex'), version };
	return cachedKey;
}

async function bff(path: string, apiVersion: string, token: string): Promise<unknown> {
	for (const fresh of [false, true]) {
		const k = await webAppKey(fresh);
		const res = await request(`${BFF_ORIGIN}/${path}`, {
			headers: { authorization: `Bearer ${token}`, 'x-api-key': k.key, 'x-api-version': apiVersion, 'x-lunchr-platform': 'web', 'x-lunchr-app-version': k.version, 'accept-language': 'fr', 'content-type': 'application/json', accept: 'application/json', 'user-agent': USER_AGENT, origin: TEAM_ORIGIN, referer: `${TEAM_ORIGIN}/` }
		});
		if (res.status >= 500) throw down();
		if (res.ok) return res.json().catch(() => null);
		if (res.status !== 401 && res.status !== 403) throw changed(`${path.split('?')[0]} (HTTP ${res.status})`);
	}
	throw changed('accès refusé à l’API des salariés');
}

export interface SwileRead {
	wallets: SwileWallet[];
	operations: SwileOperation[];
}

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

let running: Promise<SwileRead> | null = null;

/**
 * Balances, then the operations from `since` (a day; about a year back without one), newest page
 * first. One read at a time: two refreshes with the same token would void the session.
 */
export function readSwile(since?: string): Promise<SwileRead> {
	running ??= readNow(since).finally(() => (running = null));
	return running;
}

async function readNow(since?: string): Promise<SwileRead> {
	const token = await accessToken();
	const wallets = parseWallets(await bff('api/wallets/get-wallets', '0', token));
	if (!wallets) throw changed('soldes');
	const start = since ?? daysAgo(FIRST_READ_DAYS);
	const operations: SwileOperation[] = [];
	let before: string | null = null;
	for (let page = 0; page < MAX_PAGES; page++) {
		const query = new URLSearchParams({ per: String(PAGE_SIZE) });
		if (before) query.set('before', before);
		const parsed = parseOperationsPage(await bff(`api/operations/list-user-operations?${query}`, '0', token));
		if (!parsed) throw changed('opérations');
		operations.push(...parsed.operations.filter((o) => o.date >= start));
		if (!parsed.next || (parsed.oldest && parsed.oldest < start)) break;
		before = parsed.next;
	}
	return { wallets, operations };
}

const STORE_API = 'https://store-api.swile.co/shop-api';
const STORE_FILES_HOST = 'store-files.swile.co';
const STORE_CHANNEL = 'default';
const ORDERS_PAGE = 30;
const AUTHENTICATE = 'mutation authenticate($token: String!) { authenticate(input: { swile: { token: $token } }, rememberMe: true) { ... on CurrentUser { id } } }';
const ORDERS = 'query orders($take: Int!, $skip: Int!) { activeCustomer { orders(options: { take: $take, skip: $skip, sort: { orderPlacedAt: DESC }, filter: { orderPlacedAt: { isNull: false }, state: { notIn: ["AddingItems", "ArrangingPayment"] } } }) { totalItems items { id code state orderPlacedAt createdAt totalWithTax lines { quantity unitPriceWithTax productVariant { name product { name } } } payments { method amount state } } } } }';
const EXTERNAL = 'query externalOrdersByOrder($id: ID!, $take: Int!, $skip: Int!) { externalOrdersByOrder(id: $id, options: { take: $take, skip: $skip }) { items { vendorName externalOrderId } totalItems } }';
const TICKETS = 'query getOrderTickets($orderId: ID!) { getOrderTickets(orderId: $orderId) { url filename type } }';

export interface ShopCookie {
	name: string;
	/** `Domain` attribute (lowercase, no leading dot), '' for a cookie of the shop host only. */
	domain: string;
	value: string;
}

/**
 * Cookies after a response, kept apart by name AND domain as a browser does: the shop clears a
 * host-only `swile-shop` while its session lives in the `.swile.co` one, which must stay.
 */
export function applySetCookies(jar: readonly ShopCookie[], lines: readonly string[], now = Date.now()): ShopCookie[] {
	let out = [...jar];
	for (const line of lines) {
		const [pair, ...attrs] = line.split(';');
		const eq = pair!.indexOf('=');
		if (eq <= 0) continue;
		const name = pair!.slice(0, eq).trim();
		const value = pair!.slice(eq + 1).trim();
		const attr = (key: string) => attrs.map((a) => a.trim()).find((a) => a.toLowerCase().startsWith(`${key}=`))?.slice(key.length + 1);
		const domain = (attr('domain') ?? '').toLowerCase().replace(/^\./, '');
		const expires = attr('expires');
		const gone = !value || attr('max-age') === '0' || (expires !== undefined && Date.parse(expires) < now);
		out = out.filter((c) => !(c.name === name && c.domain === domain));
		if (!gone) out.push({ name, domain, value });
	}
	return out;
}

/** Signs in to the gift shop with the Swile access token (the shop keeps a session cookie), then runs its GraphQL queries. */
async function storeSession(token: string): Promise<(query: string, variables?: Record<string, unknown>) => Promise<unknown>> {
	const k = await webAppKey();
	const headers: Record<string, string> = { authorization: `Bearer ${token}`, 'x-api-key': k.key, 'x-lunchr-platform': 'web', 'x-lunchr-app-version': k.version, 'vendure-token': STORE_CHANNEL, 'content-type': 'application/json', accept: 'application/json', 'user-agent': USER_AGENT, origin: TEAM_ORIGIN, referer: `${TEAM_ORIGIN}/` };
	let jar: ShopCookie[] = [{ name: 'lunchr:jwt', domain: '', value: token }];
	const post = async (query: string, variables: Record<string, unknown> = {}) => {
		const res = await request(STORE_API, { method: 'POST', headers: { ...headers, cookie: jar.map((c) => `${c.name}=${c.value}`).join('; ') }, body: JSON.stringify({ query, variables }) });
		jar = applySetCookies(jar, res.headers.getSetCookie());
		const bearer = res.headers.get('vendure-auth-token');
		if (bearer) headers['vendure-auth-token'] = bearer;
		if (res.status >= 500) throw down();
		if (!res.ok) throw changed(`boutique (HTTP ${res.status})`);
		return res.json().catch(() => null);
	};
	const auth = (await post(AUTHENTICATE, { token })) as { data?: { authenticate?: { id?: string } } } | null;
	if (!auth?.data?.authenticate?.id) throw changed('connexion à la boutique');
	return post;
}

export interface OrderVault {
	has(name: string): boolean;
	put(name: string, content: Buffer): void;
}

/** PDF links of an order, the e-ticket(s) first, then the invoice and the rest. */
export function ticketFiles(tickets: unknown): { url: string; kind: 'ticket' | 'invoice' | 'other' }[] {
	if (!Array.isArray(tickets)) return [];
	const kindOf = (type: unknown) => (type === 'ticket' ? 'ticket' : type === 'invoice' ? 'invoice' : 'other') as 'ticket' | 'invoice' | 'other';
	const rank = { ticket: 0, other: 1, invoice: 2 };
	return tickets
		.filter((t): t is { url: string; type?: unknown } => !!t && typeof t === 'object' && typeof (t as { url?: unknown }).url === 'string' && !!(t as { url: string }).url)
		.map((t, i) => ({ url: t.url, kind: kindOf(t.type), i }))
		.sort((a, b) => rank[a.kind] - rank[b.kind] || a.i - b.i)
		.map(({ url, kind }) => ({ url, kind }));
}

export const ticketUrls = (tickets: unknown): string[] => ticketFiles(tickets).map((f) => f.url);

/** The gift-shop orders, each with its PDFs stored in the vault (those already there are not downloaded again). */
export async function readSwileOrders(vault: OrderVault): Promise<SwileOrder[]> {
	const token = await accessToken();
	const query = await storeSession(token);
	const orders: SwileOrder[] = [];
	for (let skip = 0; skip < 600; skip += ORDERS_PAGE) {
		const page = parseOrdersPage(await query(ORDERS, { take: ORDERS_PAGE, skip }));
		if (!page) throw changed('commandes de la boutique');
		orders.push(...page.orders);
		if (skip + ORDERS_PAGE >= page.total) break;
	}
	for (const order of orders) {
		await query(EXTERNAL, { id: order.id, take: 15, skip: 0 });
		const body = (await query(TICKETS, { orderId: order.id })) as { data?: { getOrderTickets?: unknown } } | null;
		const files = ticketFiles(body?.data?.getOrderTickets);
		const names = orderFileNames(order, files.map((f) => f.kind), (n) => vault.has(n));
		for (const [i, { url }] of files.entries()) {
			const name = names[i]!;
			if (!vault.has(name)) {
				if (new URL(url).host !== STORE_FILES_HOST) continue;
				const res = await request(url, { headers: { 'user-agent': USER_AGENT } });
				const bytes = Buffer.from(await res.arrayBuffer());
				if (!res.ok || bytes.subarray(0, 5).toString('latin1') !== '%PDF-') continue;
				vault.put(name, bytes);
			}
			order.documents.push(name);
		}
	}
	return orders;
}
