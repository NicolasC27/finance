import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deleteSecret, readSecret, writeSecret } from './trousseau.ts';
import { decodeHtml, parseLoginForm, portalLinks, isLoginPage, tabAccess, tabUrl, PORTAL_ORIGIN, type PortalLink } from '../src/lib/infoportageForm.ts';
import { DOC_KINDS, missingKinds, parsePayslipTab, vaultName, type DocKind, type PortalMonth } from '../src/lib/infoportageDocs.ts';

/**
 * InfoPortage portal (infoportage.vsportage.com), SERVER side: the umbrella company has no API, so
 * the server signs in like the browser does (login page read each time for the form's action and
 * hidden fields, then the form posted) and keeps the session cookies in memory. Login and password
 * live in the system keyring and never go back to the browser nor into a log or an error message.
 * The documents sit in the « Mes bulletins de paie » tab of /o_hr/myinfos/ (AJAX tab, one row per
 * pay month with the payslip, the activity statement and the expense report): the server reads
 * that tab and downloads (GET only) the PDFs of a month that the encrypted vault does not hold yet;
 * the app imports them from the vault. Plus a dev-only exploration that saves the portal's pages.
 */

export interface InfoPortageCredentials {
	login: string;
	password: string;
}

export type InfoPortageFailure = 'credentials' | 'changed' | 'down';

export class InfoPortageError extends Error {
	readonly code: InfoPortageFailure;
	constructor(code: InfoPortageFailure, message: string) {
		super(message);
		this.code = code;
	}
}

const keyringEntry = () => ({ secret: 'infoportage', espace: process.env.BUDGET_DB_NOM ?? 'principale' });
const LOGIN_URL = `${PORTAL_ORIGIN}/common/login/`;
const HOME_URL = `${PORTAL_ORIGIN}/o_hr/myinfos/`;
const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const TIMEOUT_MS = 30_000;
const EXPLORE_MAX_PAGES = 15;
const EXPLORE_DEPTH = 2;
const EXPLORE_TABS = ['tab_payslips', 'tab_documents', 'tab_hrdocs', 'tab_contracts'];
const changed = (step: string) => new InfoPortageError('changed', `Le portail InfoPortage a changé (étape : ${step}) : dépose les PDF à la main en attendant une mise à jour.`);

export function areValidCredentials(c: unknown): c is InfoPortageCredentials {
	if (!c || typeof c !== 'object') return false;
	const { login, password } = c as Record<string, unknown>;
	return typeof login === 'string' && login.trim().length >= 1 && login.trim().length <= 200 && typeof password === 'string' && password.length >= 1 && password.length <= 200;
}

export async function readInfoPortageCredentials(): Promise<InfoPortageCredentials | null> {
	const raw = await readSecret(keyringEntry());
	if (!raw) return null;
	try {
		const c: unknown = JSON.parse(raw);
		return areValidCredentials(c) ? { login: c.login.trim(), password: c.password } : null;
	} catch {
		return null;
	}
}

export async function saveInfoPortageCredentials(c: InfoPortageCredentials): Promise<void> {
	await writeSecret('Budget FinTech — compte InfoPortage (portail salarié)', keyringEntry(), JSON.stringify({ login: c.login.trim(), password: c.password }));
}

export const deleteInfoPortageCredentials = (): Promise<void> => deleteSecret(keyringEntry());

/** A browser-like session on the portal host only: cookies kept in memory, redirects followed by hand and never off the portal. */
export class Session {
	private jar = new Map<string, string>();

	private store(line: string) {
		const [pair, ...attrs] = line.split(';');
		const eq = pair!.indexOf('=');
		if (eq <= 0) return;
		const name = pair!.slice(0, eq).trim();
		const value = pair!.slice(eq + 1).trim();
		const gone = attrs.some((a) => {
			const [k, v = ''] = a.split('=').map((x) => x.trim());
			const key = k!.toLowerCase();
			return (key === 'max-age' && !(Number(v) > 0)) || (key === 'expires' && Date.parse(v) < Date.now());
		});
		if (gone || value === '' || value === 'deleted') this.jar.delete(name);
		else this.jar.set(name, value);
	}

	async fetch(url: string, init: RequestInit = {}): Promise<{ res: Response; url: string }> {
		let current = url;
		let method = init.method ?? 'GET';
		let body = init.body;
		for (let hop = 0; hop < 10; hop++) {
			if (new URL(current).origin !== PORTAL_ORIGIN) throw changed('redirection hors du portail');
			const headers = new Headers(init.headers);
			headers.set('user-agent', USER_AGENT);
			headers.set('accept-language', 'fr-FR,fr;q=0.9');
			if (this.jar.size) headers.set('cookie', [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '));
			let res: Response;
			try {
				res = await fetch(current, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
			} catch {
				throw new InfoPortageError('down', 'Le portail InfoPortage ne répond pas : réessaie plus tard.');
			}
			for (const line of res.headers.getSetCookie()) this.store(line);
			const location = res.headers.get('location');
			if (res.status >= 300 && res.status < 400 && location) {
				current = new URL(location, current).toString();
				method = 'GET';
				body = undefined;
				continue;
			}
			if (res.status >= 500) throw new InfoPortageError('down', `Portail InfoPortage indisponible (HTTP ${res.status}) : réessaie plus tard.`);
			return { res, url: current };
		}
		throw changed('trop de redirections');
	}

	async page(url: string): Promise<{ html: string; url: string; type: string }> {
		const { res, url: final } = await this.fetch(url, { headers: { accept: 'text/html,application/xhtml+xml' } });
		const type = res.headers.get('content-type') ?? '';
		return { html: decodeHtml(new Uint8Array(await res.arrayBuffer()), type), url: final, type };
	}
}

/** Signs in to the portal; the session then reads the employee pages. */
export async function infoPortageLogin(c: InfoPortageCredentials): Promise<Session> {
	const s = new Session();
	const start = await s.page(LOGIN_URL);
	const form = parseLoginForm(start.html, start.url);
	if (!form) throw changed('formulaire de connexion introuvable');
	const fields = new URLSearchParams(form.hidden);
	fields.set(form.loginField, c.login.trim());
	fields.set(form.passwordField, c.password);
	if (form.submit) fields.set(form.submit.name, form.submit.value);
	const posted = await s.fetch(form.action, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded', origin: PORTAL_ORIGIN, referer: start.url, accept: 'text/html,application/xhtml+xml,application/json' },
		body: fields.toString()
	});
	await posted.res.arrayBuffer();
	const home = await s.page(HOME_URL);
	if (isLoginPage(home.html, home.url)) throw new InfoPortageError('credentials', 'Identifiant ou mot de passe InfoPortage refusé.');
	return s;
}

/** Signs in and out: true when the portal accepted the credentials (errors say why not). */
export async function testInfoPortage(c: InfoPortageCredentials): Promise<{ ok: true }> {
	await infoPortageLogin(c);
	return { ok: true };
}

export interface ExploredPage {
	file: string;
	url: string;
	title: string;
	depth: number;
	/** Links that look like documents (PDF, download): listed, never fetched. */
	documents: PortalLink[];
}

const slug = (url: string) =>
	new URL(url).pathname
		.replace(/[^a-z0-9]+/gi, '-')
		.replace(/^-|-$/g, '')
		.slice(0, 60) || 'racine';
const titleOf = (html: string) => /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim() ?? '';

/**
 * Dev-only map of the portal: the employee home page, then every same-site page it links to whose
 * address or text speaks of pay, activity, expenses or documents (two levels, fifteen pages at
 * most, GET only, logout and document links never followed), saved as HTML in `dir` with an
 * index. The pages hold personal data: `dir` must be outside the project.
 */
export async function exploreInfoPortage(c: InfoPortageCredentials, dir: string): Promise<ExploredPage[]> {
	const s = await infoPortageLogin(c);
	await mkdir(dir, { recursive: true });
	const seen = new Set<string>();
	const queue: { url: string; depth: number }[] = [{ url: HOME_URL, depth: 0 }, { url: `${PORTAL_ORIGIN}/o_homepage/`, depth: 1 }];
	const out: ExploredPage[] = [];
	while (queue.length && out.length < EXPLORE_MAX_PAGES) {
		const { url, depth } = queue.shift()!;
		if (seen.has(url)) continue;
		seen.add(url);
		let page: { html: string; url: string; type: string };
		try {
			page = await s.page(url);
		} catch {
			continue;
		}
		if (!page.type.includes('html')) continue;
		const links = portalLinks(page.html, page.url);
		const file = `${String(out.length + 1).padStart(2, '0')}-${slug(page.url)}.html`;
		await writeFile(join(dir, file), page.html);
		out.push({ file, url: page.url, title: titleOf(page.html), depth, documents: links.filter((l) => l.document) });
		if (depth >= EXPLORE_DEPTH) continue;
		for (const l of links) if (l.relevant && !l.document && !l.logout && !seen.has(l.url)) queue.push({ url: l.url, depth: depth + 1 });
	}
	const home = await s.page(HOME_URL);
	const access = tabAccess(home.html);
	if (access) {
		for (const tid of EXPLORE_TABS) {
			try {
				const { res } = await s.fetch(tabUrl(home.url, tid, access), { headers: { accept: 'application/json', 'x-requested-with': 'XMLHttpRequest', referer: home.url } });
				const raw = decodeHtml(new Uint8Array(await res.arrayBuffer()), res.headers.get('content-type') ?? '');
				let html = raw;
				try {
					const json: unknown = JSON.parse(raw);
					if (json && typeof json === 'object' && typeof (json as { html?: unknown }).html === 'string') html = (json as { html: string }).html;
				} catch {
					html = raw;
				}
				const file = `tab-${tid}.html`;
				await writeFile(join(dir, file), html);
				out.push({ file, url: tabUrl(home.url, tid, { uid: 'uid', secu: 'secu' }), title: tid, depth: 1, documents: portalLinks(html, home.url).filter((l) => l.document) });
			} catch {
				continue;
			}
		}
	}
	await writeFile(join(dir, 'index.json'), JSON.stringify(out, null, '\t'));
	return out;
}

/** The employee page's « Mes bulletins de paie » tab, read into pay months. */
async function payslipRows(s: Session): Promise<PortalMonth[]> {
	const home = await s.page(HOME_URL);
	if (isLoginPage(home.html, home.url)) throw new InfoPortageError('credentials', 'Session InfoPortage refusée : reconnecte le compte.');
	const access = tabAccess(home.html);
	if (!access) throw changed('onglets de « Mes informations »');
	const { res } = await s.fetch(tabUrl(home.url, 'tab_payslips', access), { headers: { accept: 'application/json', 'x-requested-with': 'XMLHttpRequest', referer: home.url } });
	const raw = decodeHtml(new Uint8Array(await res.arrayBuffer()), res.headers.get('content-type') ?? '');
	let html: string;
	try {
		const json: unknown = JSON.parse(raw);
		html = json && typeof json === 'object' && typeof (json as { html?: unknown }).html === 'string' ? (json as { html: string }).html : '';
	} catch {
		throw changed('onglet « Mes bulletins de paie »');
	}
	if (!/PayslipGrid/.test(html)) throw changed('onglet « Mes bulletins de paie »');
	return parsePayslipTab(html, home.url);
}

/** Where the downloads go: the encrypted vault of the app's database. */
export interface DocumentVault {
	has(name: string): boolean;
	put(name: string, content: Buffer): void;
}

export interface MonthFetch {
	month: string;
	/** Kinds the portal lists for that month. */
	listed: DocKind[];
	/** Vault names downloaded by this pass. */
	downloaded: string[];
	/** Kinds the vault still lacks after this pass. */
	missing: DocKind[];
}

/**
 * Downloads the documents of a pay month the vault does not hold yet (GET only on the portal's
 * attachment viewer, which serves the PDF itself); a file that is not a PDF is refused.
 */
async function downloadRow(s: Session, row: PortalMonth | undefined, month: string, vault: DocumentVault): Promise<string[]> {
	const downloaded: string[] = [];
	for (const doc of row?.docs ?? []) {
		const name = vaultName(month, doc);
		if (vault.has(name)) continue;
		const { res } = await s.fetch(doc.url, { headers: { accept: 'application/pdf', referer: HOME_URL } });
		const bytes = Buffer.from(await res.arrayBuffer());
		if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw changed(`téléchargement de la ${doc.kind === 'paie' ? 'fiche de paie' : doc.kind === 'compte' ? 'compte d’activité' : 'note de frais'}`);
		vault.put(name, bytes);
		downloaded.push(name);
	}
	return downloaded;
}

export async function fetchMonth(c: InfoPortageCredentials, month: string, vault: DocumentVault, names: () => readonly string[]): Promise<MonthFetch> {
	const s = await infoPortageLogin(c);
	const row = (await payslipRows(s)).find((r) => r.month === month);
	const downloaded = await downloadRow(s, row, month, vault);
	return { month, listed: DOC_KINDS.filter((k) => row?.docs.some((d) => d.kind === k)), downloaded, missing: missingKinds(names(), month) };
}

/** Every pay month the portal lists (#288): the documents the vault does not hold yet, in one sign-in. */
export async function fetchAllMonths(c: InfoPortageCredentials, vault: DocumentVault): Promise<{ months: string[]; downloaded: string[] }> {
	const s = await infoPortageLogin(c);
	const rows = await payslipRows(s);
	const downloaded: string[] = [];
	for (const row of rows) downloaded.push(...(await downloadRow(s, row, row.month, vault)));
	return { months: rows.map((r) => r.month), downloaded };
}
