/** Turns what a page declares into a product. Nothing is read from the visible text: a price is declared or left empty. */

export function parsePrice(value) {
	if (typeof value === 'number') return value > 0 && Number.isFinite(value) ? value : null;
	if (typeof value !== 'string') return null;
	let text = value.replace(/[^\d.,]/g, '');
	if (!/\d/.test(text)) return null;
	const comma = text.lastIndexOf(',');
	const dot = text.lastIndexOf('.');
	if (comma >= 0 && dot >= 0) {
		const decimal = comma > dot ? ',' : '.';
		text = text.replaceAll(decimal === ',' ? '.' : ',', '').replace(decimal, '.');
	} else if (comma >= 0) {
		text = /,\d{1,2}$/.test(text) ? text.replace(',', '.') : text.replaceAll(',', '');
	} else if (dot >= 0 && !/\.\d{1,2}$/.test(text)) {
		text = text.replaceAll('.', '');
	}
	const price = Number(text);
	return price > 0 && Number.isFinite(price) ? price : null;
}

function isProduct(node) {
	const type = node?.['@type'];
	return type === 'Product' || (Array.isArray(type) && type.includes('Product'));
}

function findProduct(node) {
	if (!node || typeof node !== 'object') return null;
	if (Array.isArray(node)) {
		for (const item of node) {
			const found = findProduct(item);
			if (found) return found;
		}
		return null;
	}
	if (isProduct(node)) return node;
	return findProduct(node['@graph']) ?? findProduct(node.mainEntity);
}

function readOffer(offers) {
	const list = Array.isArray(offers) ? offers : offers ? [offers] : [];
	for (const offer of list) {
		const price = parsePrice(offer?.price ?? offer?.lowPrice ?? offer?.priceSpecification?.price);
		if (price !== null) return { price, currency: offer.priceCurrency ?? offer.priceSpecification?.priceCurrency ?? '' };
	}
	return { price: null, currency: '' };
}

function productFromJsonLd(blocks) {
	for (const block of blocks) {
		try {
			const product = findProduct(JSON.parse(block));
			if (product) return product;
		} catch {
			continue;
		}
	}
	return null;
}

export function siteOf(url) {
	try {
		return new URL(url).hostname.replace(/^www\./, '');
	} catch {
		return '';
	}
}

function absoluteImage(value, pageUrl) {
	const first = Array.isArray(value) ? value[0] : value;
	const url = typeof first === 'string' ? first : first?.url;
	if (typeof url !== 'string' || !url) return '';
	try {
		const parsed = new URL(url, pageUrl);
		return parsed.protocol === 'https:' ? parsed.href : '';
	} catch {
		return '';
	}
}

/** Whether the page says it is about a product. */
export function declaresProduct(raw) {
	const meta = raw.meta ?? {};
	return productFromJsonLd(raw.jsonLd ?? []) !== null || /product/i.test(meta['og:type'] ?? '') || parsePrice(meta['product:price:amount'] ?? meta['og:price:amount']) !== null || parsePrice(raw.itemprop?.price) !== null;
}

export function parseProduct(raw) {
	const product = productFromJsonLd(raw.jsonLd ?? []);
	const offer = readOffer(product?.offers);
	const meta = raw.meta ?? {};
	const price = offer.price ?? parsePrice(meta['product:price:amount'] ?? meta['og:price:amount']) ?? parsePrice(raw.itemprop?.price);
	const currency = offer.currency || meta['product:price:currency'] || meta['og:price:currency'] || raw.itemprop?.priceCurrency || 'EUR';
	const title = String(product?.name || meta['og:title'] || raw.h1 || raw.title || '').trim();
	return { url: raw.url, title: title.slice(0, 300), price, currency: currency.slice(0, 3).toUpperCase(), site: siteOf(raw.url), imageUrl: absoluteImage(product?.image, raw.url) || absoluteImage(meta['og:image'], raw.url) };
}
