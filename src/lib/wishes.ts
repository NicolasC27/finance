/**
 * Wishes (#404), pure part shared by the page and the local server: what may be stored, one line per
 * product, and how a wish cools for thirty days before asking whether it is still wanted.
 */

export const COOLING_DAYS = 30;
export const DEFAULT_WISH_CATEGORY = 'loisirs';

export type WishStatus = 'cooling' | 'bought' | 'dropped';

export interface WishPrice {
	on: string;
	price: number;
}

export interface Wish {
	id: string;
	url: string;
	title: string;
	site: string;
	price: number | null;
	currency: string;
	image: string;
	imageUrl?: string;
	addedOn: string;
	categoryId: string;
	status: WishStatus;
	decidedOn?: string;
	prices: WishPrice[];
}

export interface IncomingWish {
	url: string;
	title: string;
	price: number | null;
	currency: string;
	image: string;
	imageUrl: string;
}

const URL_MAX = 2000;
const TITLE_MAX = 300;
const IMAGE_MAX = 400_000;
const PRICE_MAX = 10_000_000;
const IMAGE_DATA = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
const TRACKING = /^(utm_.+|gclid|fbclid|msclkid|mc_[a-z]+|ref|ref_|tag|cmp|awc|srsltid|_ga)$/i;
const STATUSES: readonly WishStatus[] = ['cooling', 'bought', 'dropped'];

const round2 = (v: number): number => Math.round(v * 100) / 100;
const dayNumber = (iso: string): number => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000;

export function siteOf(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, '');
	} catch {
		return '';
	}
}

/** The address without what only tracks the visit: the same product saved twice is one wish. */
export function canonicalUrl(url: string): string {
	const parsed = new URL(url);
	parsed.hash = '';
	for (const key of [...parsed.searchParams.keys()]) if (TRACKING.test(key)) parsed.searchParams.delete(key);
	return parsed.toString();
}

const validPrice = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v < PRICE_MAX ? round2(v) : null);

/** What the extension or the form sends, cleaned; null when there is no usable link or name. */
export function readIncoming(body: Record<string, unknown>): IncomingWish | null {
	const { url, title, price, currency, image, imageUrl } = body;
	if (typeof url !== 'string' || url.length > URL_MAX || !/^https?:\/\//i.test(url) || !siteOf(url)) return null;
	const name = typeof title === 'string' ? title.trim().slice(0, TITLE_MAX) : '';
	if (!name) return null;
	const picture = typeof image === 'string' && image.length <= IMAGE_MAX && IMAGE_DATA.test(image) ? image : '';
	const unit = typeof currency === 'string' && /^[A-Za-z]{3}$/.test(currency) ? currency.toUpperCase() : 'EUR';
	const remote = typeof imageUrl === 'string' && imageUrl.length <= URL_MAX && /^https:\/\//i.test(imageUrl) ? imageUrl : '';
	return { url, title: name, price: validPrice(price), currency: unit, image: picture, imageUrl: picture ? '' : remote };
}

/** Adds a wish, or refreshes it when the same product is already there; a dropped one starts cooling again. */
export function addWish(list: readonly Wish[], incoming: IncomingWish, today: string, id: string): { list: Wish[]; updated: boolean } {
	const url = canonicalUrl(incoming.url);
	const known = list.find((w) => canonicalUrl(w.url) === url && w.status !== 'bought');
	if (!known) {
		const wish: Wish = { id, url, title: incoming.title, site: siteOf(url), price: incoming.price, currency: incoming.currency, image: incoming.image, ...(incoming.imageUrl ? { imageUrl: incoming.imageUrl } : {}), addedOn: today, categoryId: DEFAULT_WISH_CATEGORY, status: 'cooling', prices: incoming.price === null ? [] : [{ on: today, price: incoming.price }] };
		return { list: [wish, ...list], updated: false };
	}
	const priceMoved = incoming.price !== null && incoming.price !== known.price;
	const refreshed: Wish = {
		...known,
		title: incoming.title,
		image: incoming.image || known.image,
		...(!incoming.image && !known.image && incoming.imageUrl ? { imageUrl: incoming.imageUrl } : {}),
		price: incoming.price ?? known.price,
		prices: priceMoved ? [...known.prices, { on: today, price: incoming.price! }] : known.prices
	};
	if (known.status === 'dropped') {
		refreshed.status = 'cooling';
		refreshed.addedOn = today;
		delete refreshed.decidedOn;
	}
	return { list: list.map((w) => (w.id === known.id ? refreshed : w)), updated: true };
}

/** Applies what the page may change; anything else in the patch is ignored. */
export function patchWish(list: readonly Wish[], id: string, patch: Record<string, unknown>, today: string): Wish[] {
	return list.map((w) => {
		if (w.id !== id) return w;
		const next: Wish = { ...w };
		if (STATUSES.includes(patch.status as WishStatus)) {
			next.status = patch.status as WishStatus;
			if (next.status === 'cooling') delete next.decidedOn;
			else next.decidedOn = today;
		}
		if (typeof patch.image === 'string' && (patch.image === '' || (patch.image.length <= IMAGE_MAX && IMAGE_DATA.test(patch.image)))) {
			next.image = patch.image;
			delete next.imageUrl;
		}
		if (typeof patch.categoryId === 'string' && /^[a-z_-]{1,40}$/.test(patch.categoryId)) next.categoryId = patch.categoryId;
		if ('price' in patch) {
			const price = validPrice(patch.price);
			next.price = price;
			if (price !== null && price !== w.price) next.prices = [...w.prices, { on: today, price }];
		}
		return next;
	});
}

export function cooling(addedOn: string, today: string): { elapsed: number; left: number; ripe: boolean; progress: number } {
	const elapsed = Math.max(0, dayNumber(today) - dayNumber(addedOn));
	return { elapsed, left: Math.max(0, COOLING_DAYS - elapsed), ripe: elapsed >= COOLING_DAYS, progress: Math.min(1, elapsed / COOLING_DAYS) };
}

/** Change since the first price seen; null when there is nothing to compare. */
export function priceChange(wish: Pick<Wish, 'prices'>): number | null {
	if (wish.prices.length < 2) return null;
	const delta = round2(wish.prices[wish.prices.length - 1]!.price - wish.prices[0]!.price);
	return delta === 0 ? null : delta;
}

/** Ripe wishes first, then the coolest, the newest last. */
export function sortCooling(list: readonly Wish[]): Wish[] {
	return list.filter((w) => w.status === 'cooling').sort((a, b) => a.addedOn.localeCompare(b.addedOn));
}

export const totalOf = (list: readonly Wish[]): number => round2(list.reduce((sum, w) => sum + (w.price ?? 0), 0));

/** A shop where vouchers were already spent through gift cards: its name is in the wish's site. */
export function matchesBrand(site: string, brands: readonly string[]): boolean {
	const host = site.toLowerCase();
	return brands.some((b) => b.length >= 3 && host.includes(b.toLowerCase()));
}

/** Net pay of one worked day, from the last payslip and its billed days. */
export function netPerDay(netPaid: number, refunds: number, days: number | undefined): number | null {
	if (!days || days <= 0) return null;
	const net = netPaid - Math.abs(refunds);
	return net > 0 ? net / days : null;
}
