import { deleteSecret, readSecret, writeSecret } from './trousseau.ts';
import { draftBody, isReceiptId, parseClaims, parseDrafts, parseItems, parseNatures, type LuccaClaim, type LuccaDraft, type LuccaDraftItem, type LuccaItem, type LuccaNature } from '../src/lib/lucca.ts';

/**
 * Lucca account of the umbrella company (#271), SERVER side. The server signs in like the browser
 * (login form with « Remember me ») with the e-mail and password typed in the app, once, and keeps
 * only the session cookies Lucca returns, in the system keyring: never the password. A read takes
 * the newest expense claims and their lines (GET only). When Lucca refuses the session, it is
 * forgotten and the account must be connected again. The only write (#280) makes an expense DRAFT
 * from a receipt the user picked, as the web app does (upload → inbox → wait for Lucca's reading →
 * the typed details): the user checks it and files it in a claim in Lucca, never the app.
 */

export const LUCCA_ORIGIN = 'https://infoportage.ilucca.net';
const TIMEOUT_MS = 30_000;
/** Newest claims read: the months whose PDF may not be published yet, with some margin. */
const CLAIMS_READ = 6;
const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

export type LuccaFailure = 'credentials' | 'expired' | 'changed' | 'down';

export class LuccaError extends Error {
	readonly code: LuccaFailure;
	constructor(code: LuccaFailure, message: string) {
		super(message);
		this.code = code;
	}
}

const keyringEntry = () => ({ secret: 'lucca', espace: process.env.BUDGET_DB_NOM ?? 'principale' });
const changed = (step: string) => new LuccaError('changed', `Lucca a changé (étape : ${step}) : réessaie plus tard ou reconnecte le compte.`);
const down = () => new LuccaError('down', 'Lucca ne répond pas : réessaie plus tard.');
const expired = () => new LuccaError('expired', 'Session Lucca expirée : reconnecte le compte (e-mail et mot de passe).');

export interface LuccaLogin {
	email: string;
	password: string;
}

export function isValidLogin(c: unknown): c is LuccaLogin {
	if (!c || typeof c !== 'object') return false;
	const { email, password } = c as Record<string, unknown>;
	return typeof email === 'string' && /^[^\s@]+@[^\s@]+$/.test(email.trim()) && email.length <= 200 && typeof password === 'string' && password.length > 0 && password.length <= 200;
}

interface Session {
	cookies: Record<string, string>;
}

async function readSession(): Promise<Session | null> {
	const raw = await readSecret(keyringEntry());
	if (!raw) return null;
	try {
		const v = JSON.parse(raw) as { cookies?: unknown };
		if (!v.cookies || typeof v.cookies !== 'object') return null;
		const cookies = Object.fromEntries(Object.entries(v.cookies as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'));
		return Object.keys(cookies).length ? { cookies } : null;
	} catch {
		return null;
	}
}

const saveSession = (s: Session) => writeSecret('Budget FinTech — session Lucca (cookies)', keyringEntry(), JSON.stringify(s));

export async function hasLuccaAccount(): Promise<boolean> {
	return !!(await readSession().catch(() => null));
}

export const deleteLuccaAccount = (): Promise<void> => deleteSecret(keyringEntry());

/** Cookies a response sets (name → value; an emptied cookie is dropped). */
function setCookies(res: Response, into: Record<string, string>): Record<string, string> {
	const out = { ...into };
	for (const line of res.headers.getSetCookie()) {
		const [pair, ...attrs] = line.split(';');
		const eq = pair!.indexOf('=');
		if (eq <= 0) continue;
		const name = pair!.slice(0, eq).trim();
		const value = pair!.slice(eq + 1).trim();
		const gone = !value || attrs.some((a) => /^\s*expires=/i.test(a) && Date.parse(a.split('=')[1]!) < Date.now()) || attrs.some((a) => /^\s*max-age=0\s*$/i.test(a));
		if (gone) delete out[name];
		else out[name] = value;
	}
	return out;
}

const cookieHeader = (c: Record<string, string>) =>
	Object.entries(c)
		.map(([k, v]) => `${k}=${v}`)
		.join('; ');

async function request(path: string, init: RequestInit, cookies: Record<string, string>): Promise<Response> {
	try {
		return await fetch(LUCCA_ORIGIN + path, { ...init, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'user-agent': USER_AGENT, ...(Object.keys(cookies).length ? { cookie: cookieHeader(cookies) } : {}), ...(init.headers as Record<string, string> | undefined) } });
	} catch {
		throw down();
	}
}

/** Value of the anti-forgery hidden field of the login form. */
export function formToken(html: string): string | null {
	const m = /name="__RequestVerificationToken"[^>]*value="([^"]+)"/.exec(html) ?? /value="([^"]+)"[^>]*name="__RequestVerificationToken"/.exec(html);
	return m?.[1] ?? null;
}

/** Signs in with the e-mail and the password, then keeps the session cookies only. */
export async function connectLucca(c: LuccaLogin): Promise<void> {
	let cookies: Record<string, string> = {};
	const page = await request('/identity/login', { headers: { accept: 'text/html' } }, cookies);
	if (page.status >= 500) throw down();
	cookies = setCookies(page, cookies);
	const token = formToken(await page.text());
	if (!page.ok || !token) throw changed(`page de connexion (HTTP ${page.status})`);
	const body = new URLSearchParams({ UserName: c.email.trim(), Password: c.password, IsPersistent: 'true', ReturnUrl: '/home', __RequestVerificationToken: token });
	const res = await request('/identity/login', { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html', origin: LUCCA_ORIGIN, referer: `${LUCCA_ORIGIN}/identity/login` } }, cookies);
	if (res.status >= 500) throw down();
	cookies = setCookies(res, cookies);
	if (res.status === 200) throw new LuccaError('credentials', 'E-mail ou mot de passe Lucca refusé.');
	if (res.status !== 302 && res.status !== 303) throw changed(`connexion (HTTP ${res.status})`);
	await userId(cookies);
	await saveSession({ cookies });
}

async function getJson(path: string, cookies: Record<string, string>): Promise<{ body: unknown; cookies: Record<string, string> }> {
	const res = await request(path, { headers: { accept: 'application/json' } }, cookies);
	if (res.status === 401 || res.status === 403 || (res.status === 302 && /identity\/login/.test(res.headers.get('location') ?? ''))) throw expired();
	if (res.status >= 500) throw down();
	if (!res.ok) throw changed(`${path.split('?')[0]} (HTTP ${res.status})`);
	return { body: await res.json().catch(() => null), cookies: setCookies(res, cookies) };
}

async function userId(cookies: Record<string, string>): Promise<number> {
	const { body } = await getJson('/api/v3/users/me?fields=id', cookies);
	const id = (body as { data?: { id?: unknown } } | null)?.data?.id;
	if (typeof id !== 'number') throw changed('profil');
	return id;
}

export interface LuccaRead {
	claims: LuccaClaim[];
	items: LuccaItem[];
}

let running: Promise<LuccaRead> | null = null;

/** The newest expense claims and their lines, one read at a time. */
export function readLucca(): Promise<LuccaRead> {
	running ??= readNow().finally(() => (running = null));
	return running;
}

const CLAIM_FIELDS = 'id,name,amount,declaredOn,paymentReceivedOn,status[code,name]';
const ITEM_FIELDS = 'id,expenseClaimId,purchasedOn,comment,merchant,expenseNature[id,name],processedAmounts[reimbursedAmount,netAmount,currencyId],originalTransaction[grossAmount,currencyId],expenseReceipts[id]';

async function readNow(): Promise<LuccaRead> {
	const session = await readSession();
	if (!session) throw new LuccaError('expired', 'Aucun compte Lucca enregistré.');
	try {
		let cookies = session.cookies;
		const me = await userId(cookies);
		const c = await getJson(`/api/v3/expenseClaims?ownerId=${me}&fields=${CLAIM_FIELDS}&orderBy=declaredOn,desc&paging=0,${CLAIMS_READ}`, cookies);
		cookies = c.cookies;
		const claims = parseClaims(c.body);
		if (!claims) throw changed('notes de frais');
		const items: LuccaItem[] = [];
		for (const claim of claims) {
			const r = await getJson(`/api/v3/expenseClaimItems?expenseClaimId=${claim.id}&fields=${ITEM_FIELDS}&paging=0,200`, cookies);
			cookies = r.cookies;
			const lines = parseItems(r.body);
			if (!lines) throw changed('lignes de note de frais');
			items.push(...lines);
		}
		if (cookieHeader(cookies) !== cookieHeader(session.cookies)) await saveSession({ cookies });
		return { claims, items };
	} catch (e) {
		if (e instanceof LuccaError && e.code === 'expired') await forgetIfUnchanged(session.cookies);
		throw e;
	}
}

/** A refused session is forgotten only if the keyring still holds it: a sign-in made meanwhile stays (#300). */
async function forgetIfUnchanged(cookies: Record<string, string>): Promise<void> {
	const now = await readSession().catch(() => null);
	if (now && cookieHeader(now.cookies) === cookieHeader(cookies)) await deleteLuccaAccount().catch(() => undefined);
}

async function sendJson(method: 'POST' | 'PUT', path: string, body: unknown, cookies: Record<string, string>): Promise<{ body: unknown; cookies: Record<string, string> }> {
	const res = await request(path, { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json', accept: 'application/json', origin: LUCCA_ORIGIN, referer: `${LUCCA_ORIGIN}${APP}/expenses` } }, cookies);
	if (res.status === 401 || res.status === 403 || (res.status === 302 && /identity\/login/.test(res.headers.get('location') ?? ''))) throw expired();
	if (res.status >= 500) throw down();
	if (!res.ok) throw changed(`${path.split('?')[0]} (HTTP ${res.status})`);
	return { body: await res.json().catch(() => null), cookies: setCookies(res, cookies) };
}

/** Reads with the stored session; a refused session is forgotten. */
async function withSession<T>(run: (cookies: Record<string, string>) => Promise<T>): Promise<T> {
	const session = await readSession();
	if (!session) throw new LuccaError('expired', 'Aucun compte Lucca enregistré.');
	try {
		return await run(session.cookies);
	} catch (e) {
		if (e instanceof LuccaError && e.code === 'expired') await forgetIfUnchanged(session.cookies);
		throw e;
	}
}

/** The expense natures of the account (one per name). */
export function luccaNatures(): Promise<LuccaNature[]> {
	return withSession(async (cookies) => {
		const { body } = await getJson('/api/expenseNatures?fields=id,name&paging=0,300', cookies);
		const natures = parseNatures(body);
		if (!natures) throw changed('natures de dépense');
		return natures;
	});
}

const APP = '/cleemy-expenses/6';
const ITEM_READ = 'id,ownerId,purchasedOn,merchant,comment,paymentMethodId,billable,quantity,expenseNature[id],axisSections[id,name,axisId,code,active,axis[position]],customFields,expenseReceipts[id]';
/** Lucca reads the receipt (OCR) before the details may be set: checked every 1.5 s, 45 s at most. */
const OCR_POLL_MS = 1_500;
const OCR_POLLS = 30;
export const RECEIPT_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;
export const MAX_RECEIPT = 15 * 1024 * 1024;

export interface Receipt {
	bytes: Uint8Array;
	name: string;
	type: (typeof RECEIPT_TYPES)[number];
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The draft made from the receipt with the details typed in the app → its Lucca id. */
export async function draftWith(cookies: Record<string, string>, d: LuccaDraft, receipt: Receipt, wait: (ms: number) => Promise<void> = sleep): Promise<{ id: number }> {
	const me = await userId(cookies);
	const form = new FormData();
	form.append('file', new Blob([new Uint8Array(receipt.bytes)], { type: receipt.type }), receipt.name);
	const up = await request('/lucca-files/api/uploads', { method: 'POST', body: form, headers: { accept: 'application/json', origin: LUCCA_ORIGIN } }, cookies);
	if (up.status === 401 || up.status === 403) throw expired();
	if (up.status >= 500) throw down();
	if (!up.ok) throw changed(`envoi du justificatif (HTTP ${up.status})`);
	const uploadId = ((await up.json().catch(() => null)) as { id?: unknown } | null)?.id;
	if (typeof uploadId !== 'string') throw changed('envoi du justificatif');
	const inbox = await sendJson('POST', `${APP}/services/inbox/receipts`, { uploadId, ownerId: me, sourceId: 'Ocr' }, cookies);
	const id = (inbox.body as { tempItemId?: unknown } | null)?.tempItemId;
	if (typeof id !== 'number') throw changed('brouillon');
	for (let i = 0; i < OCR_POLLS; i++) {
		const { body } = await getJson(`${APP}/services/temp-items/processing-state/${id}`, cookies);
		if ((body as { processingState?: unknown } | null)?.processingState !== 'Ocr') break;
		await wait(OCR_POLL_MS);
	}
	const read = await getJson(`/api/v3/expenseTempItems/${id}?fields=${encodeURIComponent(ITEM_READ)}`, cookies);
	const item = (read.body as { data?: unknown } | null)?.data;
	if (!item || typeof item !== 'object') throw changed('lecture du brouillon');
	let rate = 1;
	if (d.currency !== 'EUR') {
		const fx = await getJson(`${APP}/services/exchange-rate?from=${d.currency}&to=EUR&date=${d.date}`, cookies);
		const r = (fx.body as { rate?: unknown } | null)?.rate;
		if (typeof r !== 'number' || !(r > 0)) throw changed('taux de change');
		rate = r;
	}
	await sendJson('PUT', `/api/v3/expenseTempItems/${id}?noWarning=1`, draftBody(item as Record<string, unknown>, d, rate), cookies);
	return { id };
}

/** Makes an expense draft in Lucca (#280), one at a time. */
let drafting: Promise<{ id: number }> | null = null;
export function createLuccaDraft(d: LuccaDraft, receipt: Receipt): Promise<{ id: number }> {
	if (drafting) return Promise.reject(new LuccaError('down', 'Un brouillon Lucca est déjà en cours : attends qu’il soit fini.'));
	drafting = withSession((cookies) => draftWith(cookies, d, receipt)).finally(() => (drafting = null));
	return drafting;
}

const DRAFT_FIELDS = 'id,purchasedOn,comment,merchant,expenseNature[name],originalTransaction[grossAmount,currencyId],expenseReceipts[id]';

/** The expense drafts waiting in Lucca (#283), newest first. */
export function luccaDrafts(): Promise<LuccaDraftItem[]> {
	return withSession(async (cookies) => {
		const me = await userId(cookies);
		const { body } = await getJson(`/api/v3/expenseTempItems?ownerId=${me}&fields=${encodeURIComponent(DRAFT_FIELDS)}&paging=0,30`, cookies);
		const drafts = parseDrafts(body);
		if (!drafts) throw changed('brouillons');
		return drafts;
	});
}

const RECEIPT_HOPS = 3;

/** The file of a Lucca receipt (#282): followed through Lucca's redirects only, kept in memory. */
export function luccaReceipt(id: string): Promise<{ bytes: Uint8Array; type: (typeof RECEIPT_TYPES)[number] }> {
	if (!isReceiptId(id)) return Promise.reject(changed('justificatif'));
	return withSession(async (cookies) => {
		let path = `/api/v3/ExpenseReceipts/${id}/originalReceiptFile`;
		for (let hop = 0; hop <= RECEIPT_HOPS; hop++) {
			const res = await request(path, {}, cookies);
			if (res.status === 401 || res.status === 403) throw expired();
			if (res.status >= 500) throw down();
			if (res.status >= 300 && res.status < 400) {
				const next = new URL(res.headers.get('location') ?? '', LUCCA_ORIGIN);
				if (next.origin !== LUCCA_ORIGIN) throw changed('justificatif (hôte inattendu)');
				path = next.pathname + next.search;
				continue;
			}
			if (!res.ok) throw changed(`justificatif (HTTP ${res.status})`);
			const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim();
			if (!(RECEIPT_TYPES as readonly string[]).includes(type)) throw changed('justificatif (format)');
			const bytes = new Uint8Array(await res.arrayBuffer());
			if (bytes.length > MAX_RECEIPT * 2) throw changed('justificatif (trop lourd)');
			return { bytes, type: type as (typeof RECEIPT_TYPES)[number] };
		}
		throw changed('justificatif (redirections)');
	});
}
