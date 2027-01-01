/**
 * Orders of the Swile gift shop (pure, testable): gift cards and e-tickets bought with the culture
 * or gift wallets (shown « Avantage Swile » on the operations). Read from the shop's GraphQL API,
 * amounts in cents; each order's PDFs (e-tickets, gift cards) go to the encrypted vault.
 */

export interface SwileOrderLine {
	name: string;
	quantity: number;
	/** Unit price (€). */
	unit: number;
}

export interface SwileOrder {
	id: string;
	code: string;
	/** Day the order was placed. */
	date: string;
	state: string;
	/** Total (€). */
	total: number;
	lines: SwileOrderLine[];
	/** Wallets that paid it, as Swile names them (« Culture »…). */
	paidWith: string[];
	/** Vault names of its PDFs. */
	documents: string[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const cents = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) / 100 : 0);
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** One page of `activeCustomer.orders`: the paid orders and how many there are in all. Null when the answer is not the expected one. */
export function parseOrdersPage(body: unknown): { orders: SwileOrder[]; total: number } | null {
	const page = isRecord(body) && isRecord(body.data) && isRecord(body.data.activeCustomer) && isRecord(body.data.activeCustomer.orders) ? body.data.activeCustomer.orders : null;
	if (!page || !Array.isArray(page.items)) return null;
	const orders: SwileOrder[] = [];
	for (const o of page.items) {
		if (!isRecord(o)) continue;
		const payments = Array.isArray(o.payments) ? o.payments.filter(isRecord) : [];
		const date = text(o.orderPlacedAt ?? o.createdAt).slice(0, 10);
		if (!payments.length || !text(o.id) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
		const lines = (Array.isArray(o.lines) ? o.lines.filter(isRecord) : []).map((l) => {
			const variant = isRecord(l.productVariant) ? l.productVariant : {};
			const product = isRecord(variant.product) ? text(variant.product.name) : '';
			const name = text(variant.name);
			return { name: product && name && product !== name ? `${product} · ${name}` : product || name || 'Article', quantity: typeof l.quantity === 'number' ? l.quantity : 1, unit: cents(l.unitPriceWithTax) };
		});
		orders.push({ id: text(o.id), code: text(o.code), date, state: text(o.state), total: cents(o.totalWithTax), lines, paidWith: [...new Set(payments.map((p) => paymentLabel(text(p.method))))], documents: [] });
	}
	return { orders, total: typeof page.totalItems === 'number' ? page.totalItems : orders.length };
}

function paymentLabel(method: string): string {
	const m = method.toLowerCase();
	if (m.includes('culture')) return 'Culture';
	if (m.includes('gift') || m.includes('cadeau')) return 'Cadeau';
	if (m === 'wallet') return 'Swile';
	if (m.includes('card') || m.includes('carte')) return 'Carte bancaire';
	return method || 'Swile';
}

/** Vault name of an order's PDF: by day and order code, numbered when there are several. */
/**
 * Vault names of the files Swile lists for an order (#300), by kind so a file listed later never
 * takes the name of one stored before: the first e-ticket keeps the plain name (as stored so far)
 * unless that name may hold the invoice of an older listing; invoices and others get a suffix.
 */
export function orderFileNames(order: Pick<SwileOrder, 'date' | 'code' | 'id'>, kinds: readonly ('ticket' | 'invoice' | 'other')[], has: (name: string) => boolean): string[] {
	const base = orderDocumentName(order, 0).slice(0, -4);
	const seen = { ticket: 0, invoice: 0, other: 0 };
	const plainMayBeInvoice = has(`${base}.pdf`) && !has(`${base}-2.pdf`) && kinds.includes('invoice') && !has(`${base}-facture.pdf`);
	return kinds.map((k) => {
		const n = seen[k]++;
		if (k === 'ticket') return n === 0 && !plainMayBeInvoice ? `${base}.pdf` : `${base}-billet${n ? `-${n + 1}` : ''}.pdf`;
		return `${base}-${k === 'invoice' ? 'facture' : 'doc'}${n ? `-${n + 1}` : ''}.pdf`;
	});
}

export function orderDocumentName(order: Pick<SwileOrder, 'date' | 'code' | 'id'>, index: number): string {
	const code = (order.code || order.id).replace(/[^\w-]/g, '').slice(0, 32);
	return `swile/commandes/${order.date}-${code}${index ? `-${index + 1}` : ''}.pdf`;
}

/** The order an « Avantage Swile » culture spend stands for: same total, placed that day or the day before. */
export function orderOfSpend(orders: readonly SwileOrder[], date: string, amount: number): SwileOrder | undefined {
	const dayBefore = new Date(Date.parse(`${date}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
	return orders.find((o) => Math.abs(o.total - amount) < 0.005 && (o.date === date || o.date === dayBefore));
}

/** Orders read again: new ones added, known ones updated, the PDFs already attached to them kept. Newest first. */
export function mergeOrders(known: readonly SwileOrder[], read: readonly SwileOrder[]): SwileOrder[] {
	const byId = new Map(known.map((o) => [o.id, o]));
	for (const o of read) {
		const old = byId.get(o.id);
		byId.set(o.id, { ...o, documents: [...new Set([...(old?.documents ?? []), ...o.documents])] });
	}
	return [...byId.values()].sort((a, b) => b.date.localeCompare(a.date));
}

/** Address of an order on Swile, where its e-ticket can be downloaded. */
export const swileOrderUrl = (id: string): string => `https://team.swile.co/gift/history-order/${encodeURIComponent(id)}`;

/** What a gift card e-ticket gives to use it: read from its PDF by the local server, never stored again. */
export interface GiftCard {
	code: string;
	pin?: string;
	/** AAAA-MM-JJ. */
	expires?: string;
	/** Face value in €. */
	value?: number;
}

const FR_MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];

function frenchDay(s: string): string | undefined {
	const t = s.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
	const num = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t);
	if (num) return `${num[3]}-${num[2]!.padStart(2, '0')}-${num[1]!.padStart(2, '0')}`;
	const words = /^(\d{1,2})(?:er)?\s+([a-z]+)\s+(\d{4})/.exec(t);
	const m = words ? FR_MONTHS.indexOf(words[2]!) : -1;
	return words && m >= 0 ? `${words[3]}-${String(m + 1).padStart(2, '0')}-${words[1]!.padStart(2, '0')}` : undefined;
}

/** Code, PIN, expiry and value of a gift card e-ticket (its text lines); null when no code is written in it. */
export function giftCardOf(lines: readonly string[]): GiftCard | null {
	const text = lines.join('\n');
	const code = /(?:^|\s)Code\s*:\s*([A-Z0-9][A-Z0-9-]{5,40})/m.exec(text)?.[1];
	if (!code) return null;
	const pin = /Code\s+PIN\s*:\s*(\d{3,8})/i.exec(text)?.[1];
	const expiresAt = /Expire\s+le\s*:\s*([^\n]+)/i.exec(text)?.[1];
	const expires = expiresAt ? frenchDay(expiresAt) : undefined;
	const valueAt = /(\d+(?:[.,]\d{1,2})?)\s*(?:€|euros?)\b/i.exec(text)?.[1] ?? /(\d+(?:[.,]\d{1,2})?)\s*€/.exec(text)?.[1];
	const value = valueAt ? Number(valueAt.replace(',', '.')) : undefined;
	return { code, ...(pin ? { pin } : {}), ...(expires ? { expires } : {}), ...(value ? { value } : {}) };
}

/** A code as it is read aloud at the till: its own dashes kept, else groups of four. */
export function groupCode(code: string): string[] {
	if (code.includes('-')) return code.split('-').filter(Boolean);
	return code.match(/.{1,4}/g) ?? [];
}

export interface WalletCard {
	order: SwileOrder;
	card: GiftCard;
	used: boolean;
}

/** Gift cards of the shop orders: the ones left first, soonest to expire first; the spent ones after, newest first. */
export function walletCards(orders: readonly SwileOrder[], cards: Readonly<Record<string, GiftCard | null>>, used: readonly string[]): WalletCard[] {
	const spent = new Set(used);
	const out = orders.flatMap((order): WalletCard[] => {
		const card = order.documents[0] ? cards[order.documents[0]] : null;
		return card ? [{ order, card, used: spent.has(order.id) }] : [];
	});
	return out.sort((a, b) => Number(a.used) - Number(b.used) || (a.used ? b.order.date.localeCompare(a.order.date) : (a.card.expires ?? '9999').localeCompare(b.card.expires ?? '9999')));
}
