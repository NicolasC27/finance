import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { readSecret, writeSecret } from './trousseau.ts';
import { INTEREPARGNE_SITE, isInterepargneKind, statusOf, type InterepargneKind, type InterepargneStatus, type InterepargneStore } from '../src/lib/interepargne.ts';
import { hostAllowed } from './reseau.ts';

/**
 * Natixis Interépargne (#447), SERVER side. The site signs in with a strong authentication the
 * app must never go through: a Tampermonkey script, installed from the Patrimoine page, runs in the
 * user's own browser on the site once they are signed in and forwards the answers the site's own
 * pages load (savings, movements, history). It asks the site for nothing more and reads no
 * credential. The server keeps the answers in the vault (interepargne/lu.json). The script proves
 * itself with a random token kept in the keyring and written into the script when it is installed.
 */

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;
const LOOPBACK: ReadonlySet<string> = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const EXTENSION_ORIGIN = /^(chrome|moz)-extension:\/\/[a-z0-9-]+$/i;
export const STORE_NAME = 'interepargne/lu.json';
export const MAX_ANSWER = 2_000_000;

const tokenEntry = () => ({ secret: 'interepargne-script', espace: process.env.BUDGET_DB_NOM ?? 'principale' });

/** The script's token, made the first time. */
export async function scriptToken(): Promise<string> {
	const known = await readSecret(tokenEntry());
	if (known && /^[a-f0-9]{48}$/.test(known)) return known;
	const token = randomBytes(24).toString('hex');
	await writeSecret('Budget FinTech — jeton du script Interépargne', tokenEntry(), token);
	return token;
}

/** Who may send a read: this machine only, from the browser extension or the site's page, with the script's token. */
export async function pushRefusal(req: Pick<IncomingMessage, 'headers' | 'socket'>, token: () => Promise<string> = scriptToken): Promise<string | null> {
	const network = hostAllowed(req.headers.host ?? '');
	if (!LOOPBACK.has(req.socket.remoteAddress ?? '') && !network) return 'connexion non locale';
	if (!LOCAL_HOST.test(req.headers.host ?? '') && !network) return 'hôte non local';
	const origin = req.headers.origin;
	if (origin !== undefined && origin !== INTEREPARGNE_SITE && !EXTENSION_ORIGIN.test(origin)) return 'origine refusée';
	const given = Buffer.from(String(req.headers['x-budget-interepargne'] ?? ''));
	const expected = Buffer.from(await token());
	if (given.length !== expected.length || !timingSafeEqual(given, expected)) return 'jeton du script Interépargne refusé : réinstalle le script depuis la page Patrimoine';
	return null;
}

export interface Vault {
	read: (name: string) => Uint8Array | null;
	write: (name: string, bytes: Uint8Array) => void;
}

export function loadStore(v: Vault): InterepargneStore {
	const bytes = v.read(STORE_NAME);
	if (!bytes) return {};
	try {
		const parsed = JSON.parse(Buffer.from(bytes).toString('utf8')) as InterepargneStore;
		return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
	} catch {
		return {};
	}
}

/** Keeps one answer of the site: its kind and its JSON text, as the script read it. */
export function push(v: Vault, body: Record<string, unknown>, now = new Date()): { ok: true; kind: InterepargneKind } {
	if (!isInterepargneKind(body.kind)) throw new Error('lecture inconnue');
	if (typeof body.body !== 'string' || body.body.length === 0 || body.body.length > MAX_ANSWER) throw new Error('réponse vide ou trop longue');
	const data: unknown = JSON.parse(body.body);
	if (data === null || typeof data !== 'object') throw new Error('réponse inattendue');
	const store = loadStore(v);
	store[body.kind] = { at: now.toISOString(), data };
	v.write(STORE_NAME, Buffer.from(JSON.stringify(store), 'utf8'));
	return { ok: true, kind: body.kind };
}

export const status = (v: Vault): InterepargneStatus => statusOf(loadStore(v));

/** The newest savings answer, as the site gave it, for the app to turn into the savings card (#448). */
export const savingsRead = (v: Vault): { at: string | null; data: unknown } => {
	const read = loadStore(v).savings;
	return read ? { at: read.at, data: read.data } : { at: null, data: null };
};

/** The Tampermonkey script, bound to this app (address) and its token. */
export function userScript(app: string, token: string): string {
	return `// ==UserScript==
// @name         Budget — Interépargne
// @namespace    budget-fintech-local
// @version      0.2
// @description  Envoie à l'app Budget de cet ordinateur l'épargne que Natixis Interépargne affiche. Ne demande rien de plus au site et ne lit aucun identifiant.
// @match        ${INTEREPARGNE_SITE}/*
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      localhost
// @connect      127.0.0.1
// @connect      ${new URL(app).hostname}
// @run-at       document-start
// @noframes
// ==/UserScript==

(() => {
	'use strict';
	const APP = ${JSON.stringify(app)};
	const TOKEN = ${JSON.stringify(token)};
	const WANTED = /\\/saving\\/v\\d+\\/employees\\/[^/?#]+\\/(savings|movements|assetsEvolution)$/;
	const MAX = ${MAX_ANSWER};
	const page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
	if (page.__budgetInterepargne) return;
	page.__budgetInterepargne = true;

	let el = null;
	let hide = 0;
	const badge = (text, tone) => {
		if (!document.body) return;
		if (!el) {
			el = document.createElement('div');
			el.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;padding:8px 12px;border-radius:8px;font:13px system-ui,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.2);cursor:pointer';
			el.title = 'Budget — Interépargne (clic pour fermer)';
			el.onclick = () => { el.remove(); el = null; };
			document.body.appendChild(el);
		}
		el.textContent = text;
		el.style.background = tone === 'error' ? '#fde8e4' : '#e3f4ec';
		el.style.color = '#1c1c1c';
		clearTimeout(hide);
		if (tone !== 'error') hide = setTimeout(() => { if (el) el.remove(); el = null; }, 8000);
	};

	const LABELS = { savings: 'épargne du jour', movements: 'mouvements', assetsEvolution: 'historique' };
	const sent = new Map();
	const done = [];
	const push = (kind, text) => {
		if (typeof text !== 'string' || !text || text.length > MAX || sent.get(kind) === text) return;
		sent.set(kind, text);
		GM_xmlhttpRequest({
			method: 'POST',
			url: APP + '/__interepargne/push',
			headers: { 'content-type': 'application/json', 'x-budget-interepargne': TOKEN },
			data: JSON.stringify({ kind, body: text }),
			timeout: 20000,
			onload: (r) => {
				if (r.status === 200) {
					if (!done.includes(LABELS[kind])) done.push(LABELS[kind]);
					badge('✓ Envoyé à Budget : ' + done.join(', '), 'done');
				} else {
					let why = 'refus ' + r.status;
					try { const e = JSON.parse(r.responseText).error; why = Array.isArray(e) ? e.join(' ') : String(e || why); } catch (_) {}
					badge('Budget : ' + why, 'error');
				}
			},
			onerror: () => badge('Budget : app injoignable (' + APP + ')', 'error'),
			ontimeout: () => badge('Budget : app injoignable (' + APP + ')', 'error')
		});
	};

	const seen = (url, read) => {
		let u;
		try { u = new URL(url, location.href); } catch (_) { return; }
		if (!/(^|\\.)api\\.natixis\\.com$/.test(u.hostname)) return;
		const m = WANTED.exec(u.pathname);
		if (!m) return;
		try { push(m[1], read()); } catch (_) {}
	};

	const X = page.XMLHttpRequest;
	if (X && X.prototype) {
		const open = X.prototype.open;
		const send = X.prototype.send;
		X.prototype.open = function (method, url) {
			this.__budgetUrl = String(method).toUpperCase() === 'GET' ? String(url) : null;
			return open.apply(this, arguments);
		};
		X.prototype.send = function () {
			if (this.__budgetUrl) {
				this.addEventListener('load', () => {
					if (this.status !== 200) return;
					seen(this.__budgetUrl, () => (this.responseType === '' || this.responseType === 'text' ? this.responseText : this.responseType === 'json' ? JSON.stringify(this.response) : ''));
				});
			}
			return send.apply(this, arguments);
		};
	}

	const nativeFetch = page.fetch;
	if (typeof nativeFetch === 'function') {
		page.fetch = function (input, init) {
			const answer = nativeFetch.apply(this, arguments);
			try {
				const url = typeof input === 'string' ? input : input && input.url;
				const method = (init && init.method) || (input && input.method) || 'GET';
				if (url && String(method).toUpperCase() === 'GET') {
					answer.then((r) => { if (r.ok) r.clone().text().then((t) => seen(url, () => t)).catch(() => {}); }).catch(() => {});
				}
			} catch (_) {}
			return answer;
		};
	}
})();
`;
}
