import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readSecret, writeSecret } from './trousseau.ts';

/**
 * Network mode (home server, LAN or VPN only): BUDGET_RESEAU=1 and the host names it may be
 * reached at in BUDGET_HOTES (comma-separated, with the port). Every request that does not come
 * from the machine itself needs a session opened with the one password, kept as a scrypt hash in
 * the secret store. Loopback keeps the desktop rules (no password).
 */

export const SESSION_COOKIE = 'budget_session';
const SESSION_MS = 30 * 86_400_000;
const PASSWORD_ENTRY = { secret: 'mot-de-passe-reseau' };
const SESSIONS_ENTRY = { secret: 'sessions-reseau' };
const LOOPBACK: ReadonlySet<string> = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const MAX_FAILURES = 5;
const LOCK_MS = 10 * 60_000;
const PUSH_ROUTES = /^\/__(envies\/push|ameli\/push\/|interepargne\/push)/;

export const networkMode = (): boolean => process.env.BUDGET_RESEAU === '1';

export function allowedHosts(): string[] {
	return (process.env.BUDGET_HOTES ?? '')
		.split(',')
		.map((h) => h.trim().toLowerCase())
		.filter(Boolean);
}

export const isLoopback = (req: Pick<IncomingMessage, 'socket'>): boolean => LOOPBACK.has(req.socket.remoteAddress ?? '');

/** Address the browser opened the app at: https behind the reverse proxy (X-Forwarded-Proto), http otherwise. */
export function appOrigin(req: Pick<IncomingMessage, 'headers' | 'socket'>): string {
	const https = networkMode() && !isLoopback(req) && req.headers['x-forwarded-proto'] === 'https';
	return `${https ? 'https' : 'http'}://${req.headers.host ?? 'localhost'}`;
}

export const hostAllowed = (host: string): boolean => networkMode() && allowedHosts().includes(host.toLowerCase());

function scrypt(password: string, salt: Buffer): Promise<Buffer> {
	return new Promise((resolve, reject) => scryptCallback(password, salt, 32, (err, key) => (err ? reject(err) : resolve(key))));
}

export async function hashPassword(password: string): Promise<string> {
	const salt = randomBytes(16);
	return `scrypt$${salt.toString('base64')}$${(await scrypt(password, salt)).toString('base64')}`;
}

export async function passwordMatches(password: string, stored: string): Promise<boolean> {
	const [kind, salt, key] = stored.split('$');
	if (kind !== 'scrypt' || !salt || !key) return false;
	const expected = Buffer.from(key, 'base64');
	const actual = await scrypt(password, Buffer.from(salt, 'base64'));
	return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function setPassword(password: string): Promise<void> {
	if (password.length < 10) throw new Error('mot de passe trop court (10 caractères minimum)');
	await writeSecret('Budget : mot de passe réseau', PASSWORD_ENTRY, await hashPassword(password));
	sessions = new Map();
	await writeSecret('Budget : sessions réseau', SESSIONS_ENTRY, '{}');
}

// Lax: the cookie follows top-level GET navigations (back from a bank or Miele sign-in page);
// data routes still check origin, fetch site and the x-budget-data header.
const sessionCookie = (token: string, maxAgeMs: number): string =>
	`${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0, Math.floor(maxAgeMs / 1000))}`;

const digest = (token: string): string => createHash('sha256').update(token).digest('hex');

let sessions: Map<string, number> | null = null;

export async function loadSessions(): Promise<void> {
	const raw = await readSecret(SESSIONS_ENTRY).catch(() => null);
	const now = Date.now();
	let parsed: Record<string, unknown> = {};
	try {
		parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
	} catch {
		parsed = {};
	}
	sessions = new Map(Object.entries(parsed).filter((e): e is [string, number] => typeof e[1] === 'number' && e[1] > now));
}

async function saveSessions(): Promise<void> {
	if (!sessions) return;
	await writeSecret('Budget : sessions réseau', SESSIONS_ENTRY, JSON.stringify(Object.fromEntries(sessions)));
}

export function cookieToken(req: Pick<IncomingMessage, 'headers'>): string | null {
	for (const part of (req.headers.cookie ?? '').split(';')) {
		const [name, ...rest] = part.trim().split('=');
		if (name === SESSION_COOKIE) return rest.join('=') || null;
	}
	return null;
}

export function sessionValid(req: Pick<IncomingMessage, 'headers'>): boolean {
	const token = cookieToken(req);
	if (!token || !sessions) return false;
	const until = sessions.get(digest(token));
	return until !== undefined && until > Date.now();
}

const failures = new Map<string, { count: number; until: number }>();

function locked(ip: string): boolean {
	const f = failures.get(ip);
	return !!f && f.count >= MAX_FAILURES && f.until > Date.now();
}

function fail(ip: string): void {
	const f = failures.get(ip);
	const count = f && f.until > Date.now() ? f.count + 1 : 1;
	failures.set(ip, { count, until: Date.now() + LOCK_MS });
}

const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function loginPage(res: ServerResponse, status: number, notice: string): void {
	res.statusCode = status;
	res.setHeader('content-type', 'text/html; charset=utf-8');
	res.setHeader('cache-control', 'no-store');
	res.end(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Budget</title></head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;font:14px system-ui,sans-serif;background:#f4f4f2;color:#222">
<form method="post" action="/__login" style="display:grid;gap:10px;width:260px">
<label for="p" style="font-weight:600">Mot de passe</label>
<input id="p" name="password" type="password" autocomplete="current-password" autofocus required style="font:inherit;padding:8px;border:1px solid #bbb;border-radius:6px">
<button style="font:inherit;padding:8px;border:0;border-radius:6px;background:#2d5a4a;color:#fff;cursor:pointer">Ouvrir</button>
${notice ? `<p style="margin:0;color:#a33">${escapeHtml(notice)}</p>` : ''}
</form></body></html>`);
}

function readBody(req: IncomingMessage): Promise<string> {
	return new Promise((resolve, reject) => {
		let body = '';
		req.setEncoding('utf8');
		req.on('data', (chunk: string) => {
			body += chunk;
			if (body.length > 4096) req.destroy();
		});
		req.on('end', () => resolve(body));
		req.on('error', reject);
	});
}

async function login(req: IncomingMessage, res: ServerResponse): Promise<void> {
	const ip = req.socket.remoteAddress ?? '';
	if (req.method !== 'POST') return loginPage(res, 200, '');
	if (locked(ip)) return loginPage(res, 429, 'Trop d’essais : réessaie dans 10 minutes.');
	const stored = await readSecret(PASSWORD_ENTRY);
	if (!stored) return loginPage(res, 503, 'Aucun mot de passe : lance « npm run mot-de-passe » sur le serveur.');
	const password = new URLSearchParams(await readBody(req)).get('password') ?? '';
	if (!(await passwordMatches(password, stored))) {
		fail(ip);
		await new Promise((r) => setTimeout(r, 1000));
		return loginPage(res, 401, 'Mot de passe incorrect.');
	}
	failures.delete(ip);
	const token = randomBytes(32).toString('base64url');
	if (!sessions) await loadSessions();
	sessions!.set(digest(token), Date.now() + SESSION_MS);
	await saveSessions();
	res.statusCode = 303;
	res.setHeader('set-cookie', sessionCookie(token, SESSION_MS));
	res.setHeader('location', '/');
	res.end();
}

async function logout(req: IncomingMessage, res: ServerResponse): Promise<void> {
	const token = cookieToken(req);
	if (token && sessions?.delete(digest(token))) await saveSessions();
	res.statusCode = 303;
	res.setHeader('set-cookie', sessionCookie('', 0));
	res.setHeader('location', '/__login');
	res.end();
}

/** First middleware: in network mode, nothing is served to another machine without a session. */
export function networkGate(req: IncomingMessage, res: ServerResponse, next: () => void): void {
	if (!networkMode() || isLoopback(req)) return next();
	const host = req.headers.host ?? '';
	if (!hostAllowed(host)) {
		res.statusCode = 421;
		res.end('hôte non autorisé');
		return;
	}
	const path = new URL(req.url ?? '', 'http://localhost').pathname;
	const fallback = (e: unknown) => loginPage(res, 500, e instanceof Error ? e.message : String(e));
	if (path === '/__login') return void login(req, res).catch(fallback);
	if (path === '/__logout') return void logout(req, res).catch(fallback);
	if (PUSH_ROUTES.test(path)) return next();
	if (sessionValid(req)) {
		if (req.method === 'GET' && (req.headers.accept ?? '').includes('text/html')) {
			const token = cookieToken(req)!;
			res.setHeader('set-cookie', sessionCookie(token, sessions!.get(digest(token))! - Date.now()));
		}
		return next();
	}
	if (req.method === 'GET' && (req.headers.accept ?? '').includes('text/html')) {
		res.statusCode = 303;
		res.setHeader('location', '/__login');
		res.end();
		return;
	}
	res.statusCode = 401;
	res.setHeader('content-type', 'application/json');
	res.end(JSON.stringify({ error: 'session requise' }));
}
