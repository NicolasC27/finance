import { createHash, createHmac, createPrivateKey, createSign, randomBytes, timingSafeEqual, type KeyObject } from 'node:crypto';
import { deleteSecret, readSecret, writeSecret } from './trousseau.ts';

/**
 * Bank access through Enable Banking (#306), the official PSD2 account access: read only, the bank
 * sign-in happens on the bank's own page, the app never sees the password nor the codes. The
 * application id and its RSA private key (registered by the user on enablebanking.com, free in
 * restricted mode for one's own accounts) and the session id stay in the keyring.
 */

export type BankFailure = 'no-app' | 'no-session' | 'expired' | 'refused' | 'quota' | 'changed' | 'down';

export class BankError extends Error {
	readonly code: BankFailure;
	constructor(code: BankFailure, message: string) {
		super(message);
		this.code = code;
	}
}

/** Same shapes as src/lib/bankApi.ts (BankAccount, BankFetch), which maps them on the app side. */
interface BankAccount {
	uid: string;
	iban: string | null;
	name: string | null;
	currency: string;
}

type RawBankTransaction = Record<string, unknown>;

interface BankFetch {
	aspsp: string;
	accounts: (BankAccount & { aspsp: string; balance: number | null; balanceDate: string | null })[];
	transactions: RawBankTransaction[];
	failed: string[];
}

const API = 'https://api.enablebanking.com';
const TIMEOUT_MS = 30_000;
const MAX_PAGES = 60;
/** PSD2 consents last at most 180 days; the bank may give less. */
const CONSENT_DAYS = 180;
const PENDING_TTL_MS = 30 * 60_000;

const space = () => process.env.BUDGET_DB_NOM ?? 'principale';
const appEntry = () => ({ secret: 'enablebanking-app', espace: space() });
const sessionEntry = () => ({ secret: 'enablebanking-session', espace: space() });

export interface BankApp {
	appId: string;
	privateKey: string;
}

interface StoredSession {
	sessionId: string;
	validUntil: string;
	aspsp: string;
	accounts: BankAccount[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An application id (UUID) and a PEM private key that Node can read. */
export function isValidApp(c: unknown): c is BankApp {
	if (!c || typeof c !== 'object') return false;
	const { appId, privateKey } = c as Record<string, unknown>;
	if (typeof appId !== 'string' || !UUID.test(appId.trim()) || typeof privateKey !== 'string') return false;
	try {
		return createPrivateKey(privateKey).asymmetricKeyType === 'rsa';
	} catch {
		return false;
	}
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

/** RS256 JWT of the Enable Banking API (kid = application id, at most 24 h; one hour here). */
export function bankJwt(app: BankApp, now = Date.now()): string {
	const iat = Math.floor(now / 1000);
	const head = b64url(JSON.stringify({ typ: 'JWT', alg: 'RS256', kid: app.appId.trim() }));
	const body = b64url(JSON.stringify({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat, exp: iat + 3600 }));
	const key: KeyObject = createPrivateKey(app.privateKey);
	const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(key);
	return `${head}.${body}.${b64url(sig)}`;
}

async function readJsonSecret<T>(entry: Record<string, string>): Promise<T | null> {
	const raw = await readSecret(entry);
	if (!raw) return null;
	try {
		return JSON.parse(raw) as T;
	} catch {
		return null;
	}
}

async function readApp(): Promise<BankApp | null> {
	const a = await readJsonSecret<BankApp>(appEntry());
	return a && typeof a.appId === 'string' && typeof a.privateKey === 'string' ? a : null;
}

const isSession = (v: unknown): v is StoredSession => !!v && typeof (v as StoredSession).sessionId === 'string' && Array.isArray((v as StoredSession).accounts);

/** Sessions of every connected bank (one per bank); the single session kept before is read as a list of one. */
async function readSessions(): Promise<StoredSession[]> {
	const v = await readJsonSecret<unknown>(sessionEntry());
	return Array.isArray(v) ? v.filter(isSession) : isSession(v) ? [v] : [];
}

async function writeSessions(list: StoredSession[]): Promise<void> {
	if (list.length) await writeSecret('Budget FinTech — sessions bancaires Enable Banking', sessionEntry(), JSON.stringify(list));
	else await deleteSecret(sessionEntry());
}

/** Checks the id and the key with Enable Banking (GET /application) before keeping them: a key of another application is refused at once. */
export async function saveBankApp(app: BankApp): Promise<{ name: string | null; active: boolean | null }> {
	const info = (await call({ appId: app.appId.trim(), privateKey: app.privateKey }, '/application')) as { name?: unknown; active?: unknown } | null;
	await writeSecret('Budget FinTech — Enable Banking (application et clé privée)', appEntry(), JSON.stringify({ appId: app.appId.trim(), privateKey: app.privateKey.trim() }));
	return { name: typeof info?.name === 'string' ? info.name : null, active: typeof info?.active === 'boolean' ? info.active : null };
}

export async function deleteBankApp(): Promise<void> {
	await disconnectBank().catch(() => undefined);
	await deleteSecret(appEntry());
}

export async function hasBankSession(): Promise<boolean> {
	const now = new Date().toISOString();
	return (await readSessions().catch(() => [])).some((s) => s.validUntil > now);
}

async function call(app: BankApp, path: string, init: RequestInit = {}): Promise<unknown> {
	let res: Response;
	try {
		res = await fetch(API + path, { ...init, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${bankJwt(app)}` } });
	} catch {
		throw new BankError('down', 'Enable Banking ne répond pas : réessaie plus tard.');
	}
	const body = (await res.json().catch(() => null)) as { message?: unknown; error?: unknown } | null;
	const detail = typeof body?.message === 'string' ? body.message : typeof body?.error === 'string' ? body.error : '';
	if (res.status === 429) throw new BankError('quota', 'La banque limite les lectures (4 par jour sans toi) : réessaie plus tard.');
	if (res.status === 401 && /session|expired|consent/i.test(detail)) throw new BankError('expired', 'Accès à la banque expiré : reconnecte-la.');
	if ((res.status === 401 || res.status === 403) && /signature/i.test(detail)) throw new BankError('refused', 'Enable Banking refuse la signature : cette clé .pem n’est pas celle de cette application. Prends le .pem téléchargé à la création de CETTE application (le plus récent si tu en as plusieurs), ou recrée l’application.');
	if ((res.status === 401 || res.status === 403) && /kid|application/i.test(detail)) throw new BankError('refused', `Enable Banking ne connaît pas cet identifiant d’application (${detail}) : copie l’ID affiché sur la page de l’application.`);
	if (res.status === 401 || res.status === 403) throw new BankError('refused', `Enable Banking refuse l’application${detail ? ` (${detail})` : ''} : vérifie l’identifiant et la clé, et que l’application est active.`);
	if (res.status >= 500) throw new BankError('down', 'La banque ou Enable Banking ne répond pas : réessaie plus tard.');
	if (!res.ok) throw new BankError('changed', `Enable Banking : HTTP ${res.status}${detail ? ` (${detail})` : ''}.`);
	return body;
}

async function requireApp(): Promise<BankApp> {
	const app = await readApp();
	if (!app) throw new BankError('no-app', 'Enregistre d’abord ton application Enable Banking.');
	return app;
}

/** Banks of a country that accept personal accounts. */
export async function listBanks(country = 'FR'): Promise<string[]> {
	const app = await requireApp();
	const body = (await call(app, `/aspsps?country=${encodeURIComponent(country)}&psu_type=personal`)) as { aspsps?: { name?: unknown }[] } | null;
	return [...new Set((body?.aspsps ?? []).map((a) => a.name).filter((n): n is string => typeof n === 'string'))].sort((a, b) => a.localeCompare(b, 'fr'));
}

/**
 * The `state` of the bank sign-in carries the bank and the time, sealed with an HMAC keyed by the
 * application's private key: it survives a restart of the local server (Vite restarts on every
 * server file change) and nothing else can forge it. Valid 30 minutes.
 */
const seal = (app: BankApp, payload: string) => createHmac('sha256', createHash('sha256').update(app.privateKey.trim()).digest()).update(payload).digest('base64url');

export function makeState(app: BankApp, aspsp: string, now = Date.now()): string {
	const payload = `${now.toString(36)}.${Buffer.from(aspsp).toString('base64url')}.${randomBytes(6).toString('base64url')}`;
	return `${payload}.${seal(app, payload)}`;
}

export function readState(app: BankApp, state: string, now = Date.now()): string | null {
	const parts = state.split('.');
	if (parts.length !== 4) return null;
	const payload = parts.slice(0, 3).join('.');
	const want = Buffer.from(seal(app, payload));
	const got = Buffer.from(parts[3]!);
	if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
	const at = parseInt(parts[0]!, 36);
	if (!Number.isFinite(at) || now - at > PENDING_TTL_MS || at - now > 60_000) return null;
	return Buffer.from(parts[1]!, 'base64url').toString();
}

/** Starts the bank sign-in: the browser goes to the returned URL (the bank's page) and comes back on `redirectUrl`. */
export async function startBankAuth(aspsp: string, redirectUrl: string, now = new Date()): Promise<string> {
	const app = await requireApp();
	const state = makeState(app, aspsp, now.getTime());
	const validUntil = new Date(now.getTime() + CONSENT_DAYS * 86_400_000).toISOString();
	const body = (await call(app, '/auth', { method: 'POST', body: JSON.stringify({ access: { valid_until: validUntil }, aspsp: { name: aspsp, country: 'FR' }, state, redirect_url: redirectUrl, psu_type: 'personal' }) })) as { url?: unknown } | null;
	if (typeof body?.url !== 'string' || !/^https:\/\//.test(body.url)) throw new BankError('changed', 'Enable Banking n’a pas donné la page de la banque.');
	return body.url;
}

interface RawAccount {
	uid?: unknown;
	account_id?: { iban?: unknown } | null;
	name?: unknown;
	currency?: unknown;
}

/** Back from the bank: the code becomes a session (kept in the keyring with its accounts). */
export async function finishBankAuth(state: string, code: string): Promise<BankAccount[]> {
	const app = await requireApp();
	const aspsp = readState(app, state);
	if (aspsp === null) throw new BankError('refused', 'Retour de la banque trop ancien (plus de 30 min) ou d’une autre application : relance la connexion.');
	const body = (await call(app, '/sessions', { method: 'POST', body: JSON.stringify({ code }) })) as { session_id?: unknown; accounts?: RawAccount[]; access?: { valid_until?: unknown } } | null;
	if (typeof body?.session_id !== 'string') throw new BankError('changed', 'Enable Banking n’a pas ouvert la session.');
	const accounts: BankAccount[] = (body.accounts ?? []).flatMap((a) => (typeof a.uid === 'string' ? [{ uid: a.uid, iban: typeof a.account_id?.iban === 'string' ? a.account_id.iban : null, name: typeof a.name === 'string' ? a.name : null, currency: typeof a.currency === 'string' ? a.currency : 'EUR' }] : []));
	const validUntil = typeof body.access?.valid_until === 'string' ? body.access.valid_until : new Date(Date.now() + CONSENT_DAYS * 86_400_000).toISOString();
	const list = await readSessions().catch(() => []);
	const replaced = list.filter((x) => x.aspsp === aspsp && x.sessionId !== body.session_id);
	await writeSessions([...list.filter((x) => x.aspsp !== aspsp), { sessionId: body.session_id, validUntil, aspsp, accounts }]);
	for (const old of replaced) await call(app, `/sessions/${encodeURIComponent(old.sessionId)}`, { method: 'DELETE' }).catch(() => undefined);
	return accounts;
}

export interface BankAppInfo {
	name: string | null;
	active: boolean | null;
	environment: string | null;
	redirectUrls: string[];
}

/** What Enable Banking says of the application (active once « Link accounts » is done, allowed return addresses). */
export async function bankAppInfo(): Promise<BankAppInfo> {
	const app = await requireApp();
	const a = (await call(app, '/application')) as { name?: unknown; active?: unknown; environment?: unknown; redirect_urls?: unknown } | null;
	return { name: typeof a?.name === 'string' ? a.name : null, active: typeof a?.active === 'boolean' ? a.active : null, environment: typeof a?.environment === 'string' ? a.environment : null, redirectUrls: Array.isArray(a?.redirect_urls) ? a.redirect_urls.filter((u): u is string => typeof u === 'string') : [] };
}

export async function bankStatus(): Promise<{ app: boolean; sessions: Omit<StoredSession, 'sessionId'>[] }> {
	const [app, list] = await Promise.all([readApp().catch(() => null), readSessions().catch(() => [])]);
	return { app: !!app, sessions: list.map((s) => ({ validUntil: s.validUntil, aspsp: s.aspsp, accounts: s.accounts })) };
}


const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Booked operations since `since` (inclusive) and the balance of every account of the session. */
async function readAccount(app: BankApp, a: BankAccount, aspsp: string, since: string, out: BankFetch): Promise<void> {
	const id = encodeURIComponent(a.uid);
	const bal = (await call(app, `/accounts/${id}/balances`).catch((e: unknown) => {
		if (e instanceof BankError && (e.code === 'expired' || e.code === 'refused')) throw e;
		return null;
	})) as { balances?: { balance_amount?: { amount?: unknown }; balance_type?: unknown; reference_date?: unknown }[] } | null;
	const balances = bal?.balances ?? [];
	const pick = ['CLBD', 'ITBD', 'XPCD', 'CLAV', 'ITAV'].map((t) => balances.find((b) => b.balance_type === t)).find(Boolean) ?? balances[0];
	const amount = pick ? Number(pick.balance_amount?.amount) : NaN;
	out.accounts.push({ ...a, aspsp, balance: Number.isFinite(amount) ? amount : null, balanceDate: typeof pick?.reference_date === 'string' ? pick.reference_date : null });
	let key: string | null = null;
	for (let page = 0; page < MAX_PAGES; page++) {
		const q = new URLSearchParams({ date_from: since, transaction_status: 'BOOK' });
		if (key) q.set('continuation_key', key);
		const body = (await call(app, `/accounts/${id}/transactions?${q}`)) as { transactions?: RawBankTransaction[]; continuation_key?: unknown } | null;
		for (const t of body?.transactions ?? []) out.transactions.push({ ...t, account_uid: a.uid });
		key = typeof body?.continuation_key === 'string' && body.continuation_key ? body.continuation_key : null;
		if (!key) break;
	}
}

/**
 * Booked operations since `since` (inclusive) and the balance of every account of every connected
 * bank. An expired bank or one that fails is reported in `failed` while the others are still read.
 */
/** Days a bank refusing a long window (« Wrong transactions period », Boursorama) is read over instead. */
const SHORT_WINDOW_DAYS = 89;

/**
 * Reads one account; a bank refusing the window asked (HTTP 422 « Wrong transactions period » on a
 * one-year read) is read again over its last SHORT_WINDOW_DAYS days, the most it gives.
 */
async function readAccountWithin(app: BankApp, a: BankAccount, aspsp: string, since: string, out: BankFetch): Promise<void> {
	const before = { txs: out.transactions.length, accounts: out.accounts.length };
	try {
		await readAccount(app, a, aspsp, since, out);
	} catch (e) {
		const short = new Date(Date.now() - SHORT_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
		if (!(e instanceof Error) || !/wrong transactions period/i.test(e.message) || short <= since) throw e;
		out.transactions.length = before.txs;
		out.accounts.length = before.accounts;
		await readAccount(app, a, aspsp, short, out);
	}
}

export async function readBank(since: string): Promise<BankFetch> {
	if (!DAY.test(since)) throw new BankError('changed', 'Jour attendu : AAAA-MM-JJ.');
	const app = await requireApp();
	const now = new Date().toISOString();
	const list = await readSessions();
	if (!list.length) throw new BankError('no-session', 'Aucune banque connectée.');
	const out: BankFetch = { aspsp: list.map((s) => s.aspsp).join(' + '), accounts: [], transactions: [], failed: [] };
	for (const s of list) {
		if (s.validUntil <= now) {
			out.failed.push(`${s.aspsp} : accès expiré, reconnecte-la`);
			continue;
		}
		try {
			for (const a of s.accounts) await readAccountWithin(app, a, s.aspsp, since, out);
		} catch (e) {
			if (list.length === 1) throw e;
			out.failed.push(`${s.aspsp} : ${e instanceof Error ? e.message : String(e)}`);
		}
	}
	return out;
}

/** Closes the session of one bank (all without `aspsp`) at the bank, where the bank allows it, and forgets it. */
export async function disconnectBank(aspsp?: string): Promise<void> {
	const list = await readSessions().catch(() => []);
	const app = await readApp().catch(() => null);
	const gone = list.filter((s) => aspsp === undefined || s.aspsp === aspsp);
	if (app) for (const s of gone) await call(app, `/sessions/${encodeURIComponent(s.sessionId)}`, { method: 'DELETE' }).catch(() => undefined);
	await writeSessions(list.filter((s) => !gone.includes(s)));
}
