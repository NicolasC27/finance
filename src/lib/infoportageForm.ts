/**
 * Reading the InfoPortage portal's HTML (pure, testable; #244): the login form (its action and
 * hidden fields change between visits, so they are read from the page each time), whether a page
 * is the login page, and the same-site links of a page sorted into worth following, document or
 * logout.
 */

export const PORTAL_ORIGIN = 'https://infoportage.vsportage.com';

export interface LoginForm {
	/** Absolute URL the form posts to. */
	action: string;
	hidden: Record<string, string>;
	loginField: string;
	passwordField: string;
	submit: { name: string; value: string } | null;
}

export interface PortalLink {
	url: string;
	text: string;
	/** Address or text speaks of pay, activity, expenses or documents. */
	relevant: boolean;
	/** A PDF or a download: listed, never followed by the exploration. */
	document: boolean;
	logout: boolean;
}

/** Page bytes as text, in the charset the header or the page's meta tag names; undeclared, UTF-8 when the bytes are valid UTF-8, else Windows-1252 (the portal serves Latin-1 pages without saying so). */
export function decodeHtml(bytes: Uint8Array, contentType = ''): string {
	const head = new TextDecoder('latin1').decode(bytes.subarray(0, 4096));
	const declared = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1] ?? /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1];
	if (declared) {
		try {
			return new TextDecoder(declared.toLowerCase()).decode(bytes);
		} catch {
			return new TextDecoder('windows-1252').decode(bytes);
		}
	}
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		return new TextDecoder('windows-1252').decode(bytes);
	}
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ' };
const decode = (s: string) => s.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e: string) => ENTITIES[e.toLowerCase()] ?? (e.startsWith('#x') ? String.fromCodePoint(parseInt(e.slice(2), 16)) : e.startsWith('#') ? String.fromCodePoint(Number(e.slice(1))) : m));

/** Attributes of one tag, names lower-cased, values decoded. */
export function tagAttributes(tag: string): Record<string, string> {
	const out: Record<string, string> = {};
	const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
	const inner = tag.replace(/^<\s*[a-zA-Z0-9]+/, '').replace(/\/?>$/, '');
	for (const m of inner.matchAll(re)) out[m[1]!.toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? '');
	return out;
}

/** The login form of a page, null when the page has none. */
export function parseLoginForm(html: string, pageUrl: string): LoginForm | null {
	const forms = [...html.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)].map((m) => m[0]);
	const form = forms.find((f) => /type\s*=\s*["']?password/i.test(f));
	if (!form) return null;
	const open = tagAttributes(/<form\b[^>]*>/i.exec(form)![0]);
	if (!open.action) return null;
	const hidden: Record<string, string> = {};
	let loginField = '';
	let passwordField = '';
	let submit: LoginForm['submit'] = null;
	for (const m of form.matchAll(/<input\b[^>]*>/gi)) {
		const a = tagAttributes(m[0]);
		const type = (a.type ?? 'text').toLowerCase();
		if (!a.name) continue;
		if (type === 'hidden') hidden[a.name] = a.value ?? '';
		else if (type === 'password') passwordField ||= a.name;
		else if (type === 'submit') submit ??= { name: a.name, value: a.value ?? '' };
		else if (type === 'text' || type === 'email') loginField ||= a.name;
	}
	if (!loginField || !passwordField) return null;
	return { action: new URL(open.action, pageUrl).toString(), hidden, loginField, passwordField, submit };
}

/** The portal sent its login page back (address or a password form): the session is not signed in. */
export function isLoginPage(html: string, url: string): boolean {
	return /\/common\/login\b/i.test(new URL(url).pathname) || parseLoginForm(html, url) !== null;
}

const RELEVANT = /paie|bulletin|salaire|activit|compte|frais|ndf|note|document|fichier|myinfos|o_hr/i;
const DOCUMENT = /\.pdf\b|download|telecharg|téléchar|export|getfile|viewfile|attachment/i;
const LOGOUT = /logout|deconnex|déconnex|logoff|signout/i;

/** Same-site links of a page (fragments and scripts left out), each once. */
export function portalLinks(html: string, pageUrl: string): PortalLink[] {
	const out = new Map<string, PortalLink>();
	for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
		const href = tagAttributes(`<a ${m[1]}>`).href;
		if (!href || /^(#|javascript:|mailto:|tel:)/i.test(href)) continue;
		let url: URL;
		try {
			url = new URL(href, pageUrl);
		} catch {
			continue;
		}
		if (url.origin !== PORTAL_ORIGIN) continue;
		url.hash = '';
		const text = decode(m[2]!.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
		const key = url.toString();
		if (out.has(key)) continue;
		const both = `${url.pathname}${url.search} ${text}`;
		out.set(key, { url: key, text, relevant: RELEVANT.test(both), document: DOCUMENT.test(both), logout: LOGOUT.test(both) });
	}
	return [...out.values()];
}

export interface TabAccess {
	uid: string;
	secu: string;
}

/** Ids the employee page's inline script passes to its AJAX tabs (`screen.tabs.php?function=getTabContent…`), null when absent. */
export function tabAccess(html: string): TabAccess | null {
	const m = /getTabContent&tid=[^"'&]*&sid=\d+&uid=(\d+)&secu=([0-9a-f]+)/i.exec(html) ?? /getTabContent&tid="\s*\+\s*\w+\s*\+\s*"&sid=\d+&uid=(\d+)&secu=([0-9a-f]+)/i.exec(html);
	return m ? { uid: m[1]!, secu: m[2]! } : null;
}

/** Address of one AJAX tab of an employee page. */
export function tabUrl(pageUrl: string, tid: string, access: TabAccess): string {
	const url = new URL('screen.tabs.php', pageUrl);
	url.search = `function=getTabContent&tid=${encodeURIComponent(tid)}&sid=0&uid=${access.uid}&secu=${access.secu}`;
	return url.toString();
}
