import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { readSecret, writeSecret } from './trousseau.ts';
import { addWish, patchWish, readIncoming, type Wish } from '../src/lib/wishes.ts';
import { hostAllowed } from './reseau.ts';

/**
 * Wishes (#404), SERVER side: kept in the encrypted vault. The browser extension proves itself with a
 * random token from the keyring and can only add a wish; reading and changing them is for the app.
 */

const STORE_NAME = 'envies/liste.json';
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;
const LOOPBACK: ReadonlySet<string> = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export const MAX_WISH_BYTES = 600_000;

export interface WishVault {
	read: (name: string) => Uint8Array | null;
	write: (name: string, bytes: Uint8Array) => void;
}

const tokenEntry = () => ({ secret: 'envies-plugin', espace: process.env.BUDGET_DB_NOM ?? 'principale' });

export async function wishToken(): Promise<string> {
	const known = await readSecret(tokenEntry());
	if (known) return known;
	const token = randomBytes(24).toString('hex');
	await writeSecret('Budget FinTech — jeton du plugin Envies', tokenEntry(), token);
	return token;
}

/**
 * On this machine and with the token. The origin proves nothing here: a user script's request can
 * carry the shop's own, and the token is out of reach of the shop's scripts.
 */
export async function wishPushRefusal(req: Pick<IncomingMessage, 'headers' | 'socket'>): Promise<string | null> {
	const network = hostAllowed(req.headers.host ?? '');
	if (!LOOPBACK.has(req.socket.remoteAddress ?? '') && !network) return 'connexion non locale';
	if (!LOCAL_HOST.test(req.headers.host ?? '') && !network) return 'hôte non local';
	const given = Buffer.from(String(req.headers['x-budget-envies'] ?? ''));
	const token = Buffer.from(await wishToken());
	if (given.length !== token.length || !timingSafeEqual(given, token)) return 'jeton du plugin refusé';
	return null;
}

export function loadWishes(v: WishVault): Wish[] {
	const raw = v.read(STORE_NAME);
	if (!raw) return [];
	try {
		const list = JSON.parse(Buffer.from(raw).toString('utf8')) as unknown;
		return Array.isArray(list) ? (list as Wish[]) : [];
	} catch {
		return [];
	}
}

const save = (v: WishVault, list: readonly Wish[]) => v.write(STORE_NAME, Buffer.from(JSON.stringify(list), 'utf8'));
const localToday = (now: Date) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

export function pushWish(v: WishVault, body: Record<string, unknown>, now = new Date()): { updated: boolean } {
	const incoming = readIncoming(body);
	if (!incoming) throw new Error('Lien ou nom manquant.');
	const { list, updated } = addWish(loadWishes(v), incoming, localToday(now), randomBytes(8).toString('hex'));
	save(v, list);
	return { updated };
}

export function updateWish(v: WishVault, id: string, patch: Record<string, unknown>, now = new Date()): Wish[] {
	const list = patchWish(loadWishes(v), id, patch, localToday(now));
	save(v, list);
	return list;
}

export function removeWish(v: WishVault, id: string): Wish[] {
	const list = loadWishes(v).filter((w) => w.id !== id);
	save(v, list);
	return list;
}

const IMAGE_TYPES = /^image\/(jpeg|png|webp)\b/i;
const IMAGE_BYTES = 4 * 1024 * 1024;
const IMAGE_TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 3;

/** Loopback, private, link-local and other addresses that are not on the public Internet. */
export function isPrivateAddress(ip: string): boolean {
	const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
	if (isIP(v4) === 4) {
		const [a, b] = v4.split('.').map(Number) as [number, number];
		return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
	}
	const low = ip.toLowerCase();
	return low === '::' || low === '::1' || low.startsWith('fe8') || low.startsWith('fe9') || low.startsWith('fea') || low.startsWith('feb') || low.startsWith('fc') || low.startsWith('fd') || low.startsWith('ff');
}

async function assertPublic(url: URL): Promise<void> {
	if (url.protocol !== 'https:' || url.username || url.password) throw new Error('adresse d’image refusée');
	const addresses = await lookup(url.hostname, { all: true });
	if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) throw new Error('adresse d’image refusée');
}

/** Downloads one product image, after the user confirmed the wish: https, public hosts, image types only. */
export async function fetchWishImage(address: string): Promise<{ type: string; bytes: Buffer }> {
	let url = new URL(address);
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		await assertPublic(url);
		const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS) });
		if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
			url = new URL(res.headers.get('location')!, url);
			continue;
		}
		const type = res.headers.get('content-type') ?? '';
		if (!res.ok || !IMAGE_TYPES.test(type)) throw new Error('image indisponible');
		if (Number(res.headers.get('content-length') ?? 0) > IMAGE_BYTES) throw new Error('image trop lourde');
		const bytes = Buffer.from(await res.arrayBuffer());
		if (bytes.length > IMAGE_BYTES) throw new Error('image trop lourde');
		return { type: type.split(';')[0]!, bytes };
	}
	throw new Error('trop de redirections');
}

/** The Tampermonkey script, bound to this app and its token. `parser` is the extension's own reading of a page. */
export function wishUserScript(app: string, token: string, parser: string): string {
	const host = new URL(app).hostname;
	return `// ==UserScript==
// @name         Mes envies
// @namespace    budget-envies
// @version      1.0.1
// @description  Garde un produit dans ton app de budget locale, sans quitter la page.
// @match        *://*/*
// @exclude      ${app}/*
// @noframes
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      ${host}
// ==/UserScript==
(function () {
	'use strict';
	const APP = ${JSON.stringify(app)};
	const TOKEN = ${JSON.stringify(token)};
	${parser.replace(/^export /gm, '')}

	function collect() {
		const meta = {};
		for (const tag of document.querySelectorAll('meta[property], meta[name]')) {
			const key = (tag.getAttribute('property') || tag.getAttribute('name') || '').toLowerCase();
			if (key && !(key in meta)) meta[key] = tag.getAttribute('content') || '';
		}
		const prop = (name) => {
			const el = document.querySelector('[itemprop="' + name + '"]');
			return el ? el.getAttribute('content') || el.textContent || '' : '';
		};
		return {
			url: location.href,
			title: document.title,
			h1: (document.querySelector('h1')?.textContent || '').trim().slice(0, 400),
			meta,
			jsonLd: [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent || ''),
			itemprop: { price: prop('price'), priceCurrency: prop('priceCurrency') }
		};
	}

	function amazon() {
		if (!/(^|\\.)amazon\\./.test(location.hostname)) return null;
		const title = document.querySelector('#productTitle')?.textContent?.trim();
		if (!title) return null;
		const price = parsePrice(document.querySelector('#corePriceDisplay_desktop_feature_div .a-offscreen, #corePrice_feature_div .a-offscreen')?.textContent || '');
		return { url: location.origin + location.pathname, title, price, currency: 'EUR', imageUrl: document.querySelector('#landingImage')?.src || '' };
	}

	function read() {
		const raw = collect();
		const fromAmazon = amazon();
		if (fromAmazon) return { wish: fromAmazon, declared: true };
		const product = parseProduct(raw);
		return { wish: { url: product.url, title: product.title, price: product.price, currency: product.currency, imageUrl: product.imageUrl }, declared: declaresProduct(raw) };
	}

	let pill = null;
	let label = null;

	function style(el, css) {
		Object.assign(el.style, css);
	}

	function say(text, back) {
		if (!label) showPill(true);
		if (!label) return;
		label.textContent = text;
		if (back) setTimeout(() => (label.textContent = back), 2600);
	}

	function post(wish, done) {
		GM_xmlhttpRequest({
			method: 'POST',
			url: APP + '/__envies/push',
			headers: { 'content-type': 'application/json', 'x-budget-envies': TOKEN },
			data: JSON.stringify(wish),
			timeout: 8000,
			onload: (r) => done(r.status, r.responseText),
			onerror: () => done(0, ''),
			ontimeout: () => done(0, '')
		});
	}

	function flushQueue() {
		const queue = GM_getValue('queue', []);
		if (queue.length === 0) return;
		GM_setValue('queue', []);
		for (const wish of queue) post(wish, (status) => status === 0 && GM_setValue('queue', [...GM_getValue('queue', []), wish]));
	}

	function save() {
		const { wish } = read();
		if (!wish.title) return say('Pas de nom sur cette page', '♡ Garder');
		say('…');
		post(wish, (status, text) => {
			if (status === 0) {
				GM_setValue('queue', [...GM_getValue('queue', []), wish]);
				return say('App éteinte : gardé pour plus tard', '♡ Garder');
			}
			if (status === 403) return say('Jeton refusé : réinstalle depuis Envies', '♡ Garder');
			if (status < 200 || status >= 300) return say('Pas enregistré, réessaie', '♡ Garder');
			flushQueue();
			let updated = false;
			try {
				updated = JSON.parse(text).updated === true;
			} catch {}
			say(updated ? 'Déjà gardé, prix à jour' : wish.price === null ? 'Gardé, prix à compléter' : 'Gardé ✓', '♥ Gardé');
		});
	}

	function hideHere() {
		GM_setValue('hidden', [...GM_getValue('hidden', []), location.hostname]);
		pill?.remove();
		pill = null;
		label = null;
	}

	function showPill(force) {
		if (pill || (!force && GM_getValue('hidden', []).includes(location.hostname))) return;
		pill = document.createElement('div');
		pill.setAttribute('data-mes-envies', '');
		style(pill, { position: 'fixed', right: '18px', bottom: '18px', zIndex: '2147483647', display: 'flex', alignItems: 'center', background: '#1e3a9e', color: '#fff', borderRadius: '999px', boxShadow: '0 4px 16px rgba(0,0,0,.3)', font: '600 14px/1 system-ui, sans-serif' });
		label = document.createElement('button');
		label.type = 'button';
		label.textContent = '♡ Garder';
		style(label, { all: 'unset', cursor: 'pointer', padding: '13px 8px 13px 16px', color: '#fff', font: '600 14px/1 system-ui, sans-serif' });
		label.addEventListener('click', save);
		const close = document.createElement('button');
		close.type = 'button';
		close.textContent = '×';
		close.title = 'Ne plus afficher sur ce site (le menu Tampermonkey reste disponible)';
		style(close, { all: 'unset', cursor: 'pointer', padding: '13px 13px 13px 6px', color: '#fff', opacity: '.65', font: '400 16px/1 system-ui, sans-serif' });
		close.addEventListener('click', hideHere);
		pill.append(label, close);
		document.documentElement.append(pill);
	}

	function refresh() {
		if (read().declared) showPill();
		else if (pill) {
			pill.remove();
			pill = null;
			label = null;
		}
	}

	GM_registerMenuCommand('Garder cette page', save);
	flushQueue();
	refresh();
	let lastUrl = location.href;
	setInterval(() => {
		if (location.href !== lastUrl) {
			lastUrl = location.href;
			setTimeout(refresh, 900);
		}
	}, 1000);
})();
`;
}
