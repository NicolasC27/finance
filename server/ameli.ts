import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { readSecret, writeSecret } from './trousseau.ts';
import { docPdfName, emptyAmeli, isDocKey, mergeDocs, mergeWindow, parsePaymentDetail, parsePaymentRows, paymentPdfName, type AmeliData, type AmeliDoc, type AmeliNeed } from '../src/lib/ameli.ts';
import { hostAllowed } from './reseau.ts';

/**
 * Assurance Maladie (#284), SERVER side. ameli lets only real browsers in, so the app never signs
 * in itself: a Tampermonkey script, installed from the Santé page, runs in the user's own browser
 * on assure.ameli.fr once they are signed in, reads the payments with that session and sends them
 * here. The server keeps them in the vault (ameli/paiements.json, the PDFs under ameli/paiements/)
 * and never holds any ameli credential. The script proves itself with a random token kept in the
 * keyring and written into the script when it is installed.
 */

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;
const LOOPBACK: ReadonlySet<string> = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const EXTENSION_ORIGIN = /^(chrome|moz)-extension:\/\/[a-z0-9-]+$/i;
const AMELI_ORIGIN = 'https://assure.ameli.fr';
export const STORE_NAME = 'ameli/paiements.json';
const TICKET_MS = 2 * 60_000;

const tokenEntry = () => ({ secret: 'ameli-script', espace: process.env.BUDGET_DB_NOM ?? 'principale' });

/** The script's token, made the first time. */
export async function scriptToken(): Promise<string> {
	const known = await readSecret(tokenEntry());
	if (known && /^[a-f0-9]{48}$/.test(known)) return known;
	const token = randomBytes(24).toString('hex');
	await writeSecret('Budget FinTech — jeton du script ameli', tokenEntry(), token);
	return token;
}

/**
 * Who may send ameli data: this machine only (loopback, local host), from the browser extension
 * (or the ameli page itself), never from another site, with the script's token.
 */
export async function pushRefusal(req: Pick<IncomingMessage, 'headers' | 'socket'>): Promise<string | null> {
	const network = hostAllowed(req.headers.host ?? '');
	if (!LOOPBACK.has(req.socket.remoteAddress ?? '') && !network) return 'connexion non locale';
	if (!LOCAL_HOST.test(req.headers.host ?? '') && !network) return 'hôte non local';
	const origin = req.headers.origin;
	if (origin !== undefined && origin !== AMELI_ORIGIN && !EXTENSION_ORIGIN.test(origin)) return 'origine refusée';
	const given = Buffer.from(String(req.headers['x-budget-ameli'] ?? ''));
	const token = Buffer.from(await scriptToken());
	if (given.length !== token.length || !timingSafeEqual(given, token)) return 'jeton du script ameli refusé : réinstalle le script depuis la page Santé';
	return null;
}

const tickets = new Map<string, number>();

/** One-time ticket for the install link (the link is opened as a page, without the app's header). */
export function scriptTicket(now = Date.now()): string {
	for (const [t, at] of tickets) if (now - at > TICKET_MS) tickets.delete(t);
	const t = randomBytes(16).toString('hex');
	tickets.set(t, now);
	return t;
}

export function useTicket(t: string, now = Date.now()): boolean {
	const at = tickets.get(t);
	tickets.delete(t);
	return at !== undefined && now - at <= TICKET_MS;
}

/** The Tampermonkey script, bound to this app (address) and its token. */
export function userScript(app: string, token: string): string {
	return `// ==UserScript==
// @name         Budget — ameli
// @namespace    budget-fintech-local
// @version      1.3
// @description  Envoie tes paiements ameli (détail et décomptes PDF) à l'app Budget de cet ordinateur.
// @match        https://assure.ameli.fr/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      localhost
// @connect      127.0.0.1
// @connect      ${new URL(app).hostname}
// @run-at       document-idle
// @noframes
// ==/UserScript==

(async () => {
	'use strict';
	const APP = ${JSON.stringify(app)};
	const TOKEN = ${JSON.stringify(token)};
	const EVERY_MS = 6 * 3600 * 1000;
	const RECENT_WINDOWS = 2;
	const MAX_WINDOWS = 60;
	const EMPTY_TO_STOP = 6;
	const all = /[?&]budget=all/.test(location.search) || !GM_getValue('fullDone', false);
	if (!all && !/[?&]budget=1/.test(location.search) && Date.now() - GM_getValue('last', 0) < EVERY_MS) return;
	if (window.__budgetAmeli) return;
	window.__budgetAmeli = true;

	const badge = (() => {
		let el = null;
		return (text, tone) => {
			if (tone === 'hide') {
				if (el) el.remove();
				el = null;
				return;
			}
			if (!el) {
				el = document.createElement('div');
				el.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;padding:8px 12px;border-radius:8px;font:13px system-ui,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.2);cursor:pointer';
				el.title = 'Budget — ameli (clic pour fermer)';
				el.onclick = () => el.remove();
				document.body.appendChild(el);
			}
			el.textContent = text;
			el.style.background = tone === 'error' ? '#fde8e4' : tone === 'done' ? '#e3f4ec' : '#eef1f7';
			el.style.color = tone === 'error' ? '#8a2a12' : '#1d2b3a';
		};
	})();

	const send = (path, body) =>
		new Promise((resolve, reject) =>
			GM_xmlhttpRequest({
				method: 'POST',
				url: APP + path,
				headers: { 'content-type': 'application/json', 'x-budget-ameli': TOKEN },
				data: JSON.stringify(body),
				timeout: 60000,
				onload: (r) => {
					let v = null;
					try { v = JSON.parse(r.responseText); } catch (e) { v = null; }
					if (r.status === 200 && v) resolve(v);
					else reject(new Error((v && v.error && v.error[0]) || ('HTTP ' + r.status)));
				},
				onerror: () => reject(new Error('app Budget injoignable sur ' + APP)),
				ontimeout: () => reject(new Error('app Budget trop lente'))
			})
		);

	const pad = (n) => String(n).padStart(2, '0');
	const fr = (d) => pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear();
	const iso = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
	const toBase64 = (buf) => {
		const bytes = new Uint8Array(buf);
		let s = '';
		for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
		return btoa(s);
	};
	const local = (p) => typeof p === 'string' && p.startsWith('/PortailAS/');

	const now = new Date();
	let added = 0;
	let started = false;
	let failed = 0;
	const apiHeaders = () => ({ accept: 'application/json', 'Content-Type': 'application/json', 'X-Correlation-ID': crypto.randomUUID(), 'X-App-Name': 'ASDS_X', 'X-App-Version': '25.40.0', canal: '{"canal": "PORTAIL", "reduction":  "ASDS_X"}', 'X-Request-Engine': 'Axios' });
	const ym = (d) => d.getFullYear() + pad(d.getMonth() + 1);
	const pdfOf = (j) => {
		const c = j && (typeof j.contenu === 'string' ? j.contenu : j.fichierAttache && typeof j.fichierAttache.contenu === 'string' ? j.fichierAttache.contenu : typeof j.fichierAttache === 'string' ? j.fichierAttache : null);
		return c && c.startsWith('JVBER') ? c : null;
	};
	const documents = async () => {
		const docs = [];
		const ids = {};
		const last = new Date(now.getFullYear(), now.getMonth() - 1, 1);
		for (let w = 0; w < 6; w++) {
			const fin = new Date(last.getFullYear(), last.getMonth() - w * 6, 1);
			let list = null;
			for (let shrink = 0; shrink < 6 && !list; shrink++) {
				const debut = new Date(fin.getFullYear(), fin.getMonth() - 5 + shrink, 1);
				const r = await fetch('/compte/aspmm/rest/releves-mensuels/home?debutPeriode=' + ym(debut) + '&finPeriode=' + ym(fin), { credentials: 'include', headers: apiHeaders() });
				if (r.status === 401 || r.status === 403) return;
				if (r.ok) list = await r.json().catch(() => null);
			}
			if (!list || !Array.isArray(list.rubriquesMensuelles)) break;
			for (const m of list.rubriquesMensuelles) {
				const month = String((m && m.moisAnnee) || '');
				if (!/^\d{6}$/.test(month)) continue;
				const period = month.slice(0, 4) + '-' + month.slice(4);
				(m.releves || []).forEach((rel, i) => {
					if (!rel || typeof rel.identifiant !== 'string') return;
					const type = String(rel.objectType || 'Releve').replace(/[^A-Za-z]/g, '').slice(0, 40) || 'Releve';
					const key = 'releve|' + period + '|' + type + '|' + i;
					ids[key] = rel.identifiant;
					docs.push({ key, kind: 'releve', period, type });
				});
			}
			if (list.rubriquesMensuelles.length < 6) break;
		}
		let attestation = null;
		const month = iso(now).slice(0, 7);
		if (all || GM_getValue('attestationMonth', '') !== month) {
			const r = await fetch('/compte/asdem/rest/attestation-droits/attestation?withC2S=false&withEtm=false', { method: 'POST', credentials: 'include', headers: apiHeaders() });
			const pdf = r.ok ? pdfOf(await r.json().catch(() => null)) : null;
			if (pdf) {
				attestation = { key: 'attestation|' + iso(now), pdf };
				docs.push({ key: attestation.key, kind: 'attestation', period: iso(now) });
			} else failed++;
		}
		if (!docs.length) return;
		if (!started) badge('Budget : envoi des documents ameli…');
		started = true;
		const { need } = await send('/__ameli/push/docs', { docs });
		for (const key of need) {
			let pdf = attestation && key === attestation.key ? attestation.pdf : null;
			if (!pdf && ids[key]) {
				const r = await fetch('/compte/aspmm/rest/releves-mensuels/pdf/' + encodeURIComponent(ids[key]), { credentials: 'include', headers: apiHeaders() });
				pdf = r.ok ? pdfOf(await r.json().catch(() => null)) : null;
			}
			if (!pdf) {
				failed++;
				continue;
			}
			await send('/__ameli/push/doc', { key, pdf });
			added++;
		}
		if (attestation) GM_setValue('attestationMonth', month);
	};
	try {
		let empty = 0;
		for (let w = 0; w < (all ? MAX_WINDOWS : RECENT_WINDOWS); w++) {
			const to = new Date(now.getFullYear(), now.getMonth() - w * 6, now.getDate());
			const from = new Date(now.getFullYear(), now.getMonth() - (w + 1) * 6, now.getDate() + 1);
			const res = await fetch('/PortailAS/paiements.do?actionEvt=afficherPaiements&idNoCache=' + Date.now() + '&DateDebut=' + fr(from) + '&DateFin=' + fr(to) + '&Beneficiaire=tout_selectionner&afficherIJ=true&afficherPT=true&afficherInva=true&afficherRentes=true&afficherRS=true&indexPaiement=&idNotif=', { credentials: 'include' });
			let list = null;
			try { list = await res.json(); } catch (e) { list = null; }
			if (!list || typeof list.tableauPaiement !== 'string') {
				if (!started || all) break;
				throw new Error('liste des paiements illisible');
			}
			if (!started) badge(all ? 'Budget : envoi de tout l’historique ameli…' : 'Budget : envoi des paiements ameli…');
			started = true;
			if (!/rowitem/.test(list.tableauPaiement)) {
				if (++empty >= EMPTY_TO_STOP && all) break;
				continue;
			}
			empty = 0;
			if (all) badge('Budget : historique ameli… ' + fr(from).slice(3));
			const { need } = await send('/__ameli/push/list', { html: list.tableauPaiement, from: iso(from), to: iso(to) });
			for (const n of need) {
				const body = { key: n.key };
				if (local(n.detail)) body.detail = await (await fetch(n.detail, { credentials: 'include' })).text();
				if (local(n.pdf)) {
					const r = await fetch(n.pdf, { credentials: 'include' });
					if (r.ok && /pdf/i.test(r.headers.get('content-type') || '')) body.pdf = toBase64(await r.arrayBuffer());
				}
				await send('/__ameli/push/payment', body);
				added++;
			}
		}
		await documents();
		if (!started) return;
		GM_setValue('last', Date.now());
		if (all) GM_setValue('fullDone', true);
		badge('✓ Envoyé à Budget' + (added ? ' · ' + added + ' élément' + (added > 1 ? 's' : '') + ' ajouté' + (added > 1 ? 's' : '') : ' · rien de nouveau') + (failed ? ' · ' + failed + ' document' + (failed > 1 ? 's' : '') + ' non fourni' + (failed > 1 ? 's' : '') + ' par ameli' : ''), 'done');
		setTimeout(() => badge('', 'hide'), 8000);
	} catch (e) {
		badge('Budget : ' + (e && e.message ? e.message : e), 'error');
	}
})();
`;
}

export interface Vault {
	read: (name: string) => Uint8Array | null;
	write: (name: string, bytes: Uint8Array) => void;
}

export function loadStore(v: Vault): AmeliData {
	const raw = v.read(STORE_NAME);
	if (!raw) return emptyAmeli();
	try {
		const d = JSON.parse(Buffer.from(raw).toString('utf8')) as Partial<AmeliData>;
		return { payments: Array.isArray(d.payments) ? d.payments : [], documents: Array.isArray(d.documents) ? d.documents : [], ...(typeof d.readAt === 'string' ? { readAt: d.readAt } : {}) };
	} catch {
		return emptyAmeli();
	}
}

const saveStore = (v: Vault, d: AmeliData) => v.write(STORE_NAME, Buffer.from(JSON.stringify(d), 'utf8'));

const MAX_LIST = 2_000_000;
const MAX_DETAIL = 500_000;
export const MAX_PDF = 15 * 1024 * 1024;
const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** A window of the payments list from the script → what it should fetch next. */
export function pushList(v: Vault, body: Record<string, unknown>, now = new Date()): { need: AmeliNeed[] } {
	const { html, from, to } = body;
	if (typeof html !== 'string' || html.length > MAX_LIST || !isDay(from) || !isDay(to) || from > to) throw new Error('liste ameli attendue : { html, from, to }');
	const store = loadStore(v);
	const { payments, need } = mergeWindow(store.payments, parsePaymentRows(html), from, to);
	saveStore(v, { ...store, payments, readAt: now.toISOString() });
	return { need };
}

/** The detail page and the PDF of a payment from the script. */
export function pushPayment(v: Vault, body: Record<string, unknown>): { ok: true } {
	const { key, detail, pdf } = body;
	if (typeof key !== 'string' || key.length > 200) throw new Error('paiement ameli attendu : { key }');
	if (detail !== undefined && (typeof detail !== 'string' || detail.length > MAX_DETAIL)) throw new Error('détail ameli trop long');
	if (pdf !== undefined && (typeof pdf !== 'string' || pdf.length > (MAX_PDF * 4) / 3 + 4)) throw new Error('décompte ameli trop lourd');
	const store = loadStore(v);
	const i = store.payments.findIndex((p) => p.key === key);
	if (i < 0) throw new Error('paiement ameli inconnu : renvoie la liste d’abord');
	const p = { ...store.payments[i]! };
	if (typeof detail === 'string') Object.assign(p, parsePaymentDetail(detail), { detailRead: true });
	if (typeof pdf === 'string') {
		const bytes = Buffer.from(pdf, 'base64');
		if (bytes.length > 4 && bytes.subarray(0, 4).toString('latin1') === '%PDF') {
			v.write(paymentPdfName(key), bytes);
			p.pdf = paymentPdfName(key);
		}
	}
	store.payments[i] = p;
	saveStore(v, store);
	return { ok: true };
}

const MAX_DOCS = 500;

const isDoc = (d: unknown): d is AmeliDoc => {
	if (!d || typeof d !== 'object') return false;
	const { key, kind, period, type } = d as Record<string, unknown>;
	return isDocKey(key) && (kind === 'releve' ? /^\d{4}-\d{2}$/.test(String(period)) : kind === 'attestation' && /^\d{4}-\d{2}-\d{2}$/.test(String(period))) && (type === undefined || (typeof type === 'string' && type.length <= 40)) && String(key).startsWith(`${String(kind)}|${String(period)}`);
};

/** The documents the script found (#287) → the keys whose PDF it should send. */
export function pushDocs(v: Vault, body: Record<string, unknown>, now = new Date()): { need: string[] } {
	const docs = body.docs;
	if (!Array.isArray(docs) || docs.length > MAX_DOCS || !docs.every(isDoc)) throw new Error('documents ameli attendus : { docs: [{ key, kind, period, type? }] }');
	const store = loadStore(v);
	const clean = docs.map((d): AmeliDoc => ({ key: d.key, kind: d.kind, period: d.period, ...(d.type ? { type: d.type } : {}) }));
	const { documents, need } = mergeDocs(store.documents ?? [], clean);
	saveStore(v, { ...store, documents, readAt: now.toISOString() });
	return { need };
}

/** The PDF of a document announced before. */
export function pushDoc(v: Vault, body: Record<string, unknown>): { ok: true } {
	const { key, pdf } = body;
	if (!isDocKey(key) || typeof pdf !== 'string' || pdf.length > (MAX_PDF * 4) / 3 + 4) throw new Error('document ameli attendu : { key, pdf }');
	const store = loadStore(v);
	const i = (store.documents ?? []).findIndex((d) => d.key === key);
	if (i < 0) throw new Error('document ameli inconnu : renvoie la liste d’abord');
	const bytes = Buffer.from(pdf, 'base64');
	if (!(bytes.length > 4 && bytes.subarray(0, 4).toString('latin1') === '%PDF')) throw new Error('le document ameli n’est pas un PDF');
	v.write(docPdfName(key), bytes);
	store.documents![i] = { ...store.documents![i]!, pdf: docPdfName(key) };
	saveStore(v, store);
	return { ok: true };
}
