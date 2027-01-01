import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addWish, canonicalUrl, cooling, matchesBrand, netPerDay, patchWish, priceChange, readIncoming, sortCooling, totalOf, type IncomingWish, type Wish } from '../src/lib/wishes.ts';
import { declaresProduct, parsePrice, parseProduct } from '../extension/envies/parse.js';
import { isPrivateAddress, wishUserScript } from '../server/envies.ts';
import { readCaptureHash, wishBookmarklet } from '../src/lib/wishBookmarklet.ts';

const shirt: IncomingWish = { url: 'https://www.example.org/p/1?utm_source=x&size=m#top', title: 'Chemise', price: 49.9, currency: 'EUR', image: '', imageUrl: '' };

test('only a usable link and name are accepted', () => {
	assert.equal(readIncoming({ url: 'javascript:alert(1)', title: 'x' }), null);
	assert.equal(readIncoming({ url: 'file:///etc/passwd', title: 'x' }), null);
	assert.equal(readIncoming({ url: 'https://a.fr/p', title: '  ' }), null);
	assert.deepEqual(readIncoming({ url: 'https://a.fr/p', title: ' T ', price: 12.345, currency: 'usd', image: 'https://evil/x.png' }), { url: 'https://a.fr/p', title: 'T', price: 12.35, currency: 'USD', image: '', imageUrl: '' });
});

test('only an inline picture is kept', () => {
	assert.equal(readIncoming({ url: 'https://a.fr/p', title: 'T', image: 'data:image/jpeg;base64,AAAA' })!.image, 'data:image/jpeg;base64,AAAA');
	assert.equal(readIncoming({ url: 'https://a.fr/p', title: 'T', image: 'data:text/html;base64,AAAA' })!.image, '');
	assert.equal(readIncoming({ url: 'https://a.fr/p', title: 'T', image: 'data:image/jpeg;base64,"><script>' })!.image, '');
});

test('a bad price is dropped, not guessed', () => {
	for (const price of [-1, 0, '12', Number.NaN, 1e12]) assert.equal(readIncoming({ url: 'https://a.fr/p', title: 'T', price })!.price, null);
});

test('tracking is removed from the address, what selects the product stays', () => {
	assert.equal(canonicalUrl(shirt.url), 'https://www.example.org/p/1?size=m');
});

test('the same product saved twice is one wish with its price history', () => {
	const first = addWish([], shirt, '2026-11-01', 'a');
	assert.equal(first.updated, false);
	assert.equal(first.list[0]!.site, 'example.org');
	assert.equal(first.list[0]!.categoryId, 'loisirs');
	const second = addWish(first.list, { ...shirt, url: 'https://www.example.org/p/1?size=m&gclid=9', price: 39.9 }, '2026-11-05', 'b');
	assert.equal(second.updated, true);
	assert.equal(second.list.length, 1);
	assert.equal(second.list[0]!.addedOn, '2026-11-01');
	assert.equal(priceChange(second.list[0]!), -10);
});

test('saving without a price keeps the known one', () => {
	const { list } = addWish([], shirt, '2026-11-01', 'a');
	assert.equal(addWish(list, { ...shirt, price: null }, '2026-11-02', 'b').list[0]!.price, 49.9);
});

test('a dropped wish cools again, a bought one starts a new line', () => {
	const { list } = addWish([], shirt, '2026-11-01', 'a');
	const dropped = patchWish(list, 'a', { status: 'dropped' }, '2026-11-03');
	assert.equal(dropped[0]!.decidedOn, '2026-11-03');
	const back = addWish(dropped, shirt, '2026-11-10', 'b').list[0]!;
	assert.deepEqual([back.status, back.addedOn, back.decidedOn], ['cooling', '2026-11-10', undefined]);
	assert.equal(addWish(patchWish(list, 'a', { status: 'bought' }, '2026-11-03'), shirt, '2026-11-10', 'b').list.length, 2);
});

test('a patch only changes what the page may change', () => {
	const { list } = addWish([], shirt, '2026-11-01', 'a');
	const patched = patchWish(list, 'a', { status: 'nope', url: 'https://evil', categoryId: 'BAD VALUE', title: 'x' }, '2026-11-02')[0]!;
	assert.deepEqual(patched, list[0]);
	assert.equal(patchWish(list, 'a', { categoryId: 'maison' }, '2026-11-02')[0]!.categoryId, 'maison');
	assert.equal(patchWish(list, 'a', { price: 20 }, '2026-11-02')[0]!.prices.length, 2);
});

test('a wish is ripe after thirty days', () => {
	assert.deepEqual(cooling('2026-11-01', '2026-11-08'), { elapsed: 7, left: 23, ripe: false, progress: 7 / 30 });
	assert.equal(cooling('2026-11-01', '2026-12-01').ripe, true);
	assert.equal(cooling('2026-11-01', '2027-02-01').progress, 1);
});

test('the oldest comes first and decided ones leave the list', () => {
	const w = (id: string, addedOn: string, status: Wish['status'] = 'cooling') => ({ id, addedOn, status, price: 10 }) as Wish;
	assert.deepEqual(sortCooling([w('a', '2026-11-05'), w('b', '2026-10-01'), w('c', '2026-01-01', 'bought')]).map((x) => x.id), ['b', 'a']);
	assert.equal(totalOf([w('a', '2026-11-05'), { ...w('b', '2026-10-01'), price: null }]), 10);
});

test('voucher shops come from the brands already used', () => {
	assert.equal(matchesBrand('fnac.com', ['Fnac', 'Steam']), true);
	assert.equal(matchesBrand('store.steampowered.com', ['Fnac', 'Steam']), true);
	assert.equal(matchesBrand('amazon.fr', ['Fnac']), false);
	assert.equal(matchesBrand('a.fr', ['a']), false);
});

test('a day of work is net pay over billed days', () => {
	assert.equal(netPerDay(4812, 520, 22), 4292 / 22);
	assert.equal(netPerDay(4812, 520, undefined), null);
});

test('prices are read in French and English writing', () => {
	assert.equal(parsePrice('1 299,99 €'), 1299.99);
	assert.equal(parsePrice('1,299.99'), 1299.99);
	assert.equal(parsePrice('1.299,99'), 1299.99);
	assert.equal(parsePrice('49.90'), 49.9);
	assert.equal(parsePrice('1,299'), 1299);
	assert.equal(parsePrice(25), 25);
	assert.equal(parsePrice('Gratuit'), null);
	assert.equal(parsePrice(0), null);
});

const page = (extra: object) => ({ url: 'https://www.shop.fr/p/1', title: 'Titre de page | Shop', h1: 'Grand titre', meta: {}, jsonLd: [], itemprop: { price: '', priceCurrency: '' }, ...extra });

test('a product is read from its structured data first', () => {
	const jsonLd = [JSON.stringify({ '@graph': [{ '@type': 'WebPage' }, { '@type': ['Product'], name: 'Casque', offers: [{ '@type': 'AggregateOffer', lowPrice: '199,00', priceCurrency: 'EUR' }] }] })];
	assert.deepEqual(parseProduct(page({ jsonLd })), { url: 'https://www.shop.fr/p/1', title: 'Casque', price: 199, currency: 'EUR', site: 'shop.fr', imageUrl: '' });
});

test('a broken block is skipped and other declarations are used', () => {
	const product = parseProduct(page({ jsonLd: ['{not json'], meta: { 'og:title': 'Lampe', 'product:price:amount': '35.50', 'product:price:currency': 'usd' } }));
	assert.deepEqual([product.title, product.price, product.currency], ['Lampe', 35.5, 'USD']);
	assert.equal(parseProduct(page({ itemprop: { price: '12,50', priceCurrency: 'EUR' } })).price, 12.5);
});

test('without a declared price nothing is invented', () => {
	const product = parseProduct(page({}));
	assert.deepEqual([product.title, product.price], ['Grand titre', null]);
});

test('the product image is read as an absolute https address', () => {
	assert.equal(parseProduct(page({ jsonLd: [JSON.stringify({ '@type': 'Product', name: 'x', image: ['/a.jpg'] })] })).imageUrl, 'https://www.shop.fr/a.jpg');
	assert.equal(parseProduct(page({ jsonLd: [JSON.stringify({ '@type': 'Product', name: 'x', image: { url: 'https://cdn.fr/b.png' } })] })).imageUrl, 'https://cdn.fr/b.png');
	assert.equal(parseProduct(page({ meta: { 'og:image': 'http://cdn.fr/c.png' } })).imageUrl, '');
	assert.equal(parseProduct(page({ meta: { 'og:image': 'https://cdn.fr/c.png' } })).imageUrl, 'https://cdn.fr/c.png');
});

test('private addresses are never fetched', () => {
	for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.16.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1']) assert.equal(isPrivateAddress(ip), true, ip);
	for (const ip of ['8.8.8.8', '172.32.0.1', '2606:4700::1']) assert.equal(isPrivateAddress(ip), false, ip);
});

test('the bookmark is bound to the app and reads back', () => {
	const mark = wishBookmarklet('http://localhost:5173');
	assert.ok(mark.startsWith('javascript:'));
	assert.ok(decodeURIComponent(mark).includes('"http://localhost:5173"+\'/envies#garder=\''));
	assert.deepEqual(readCaptureHash(`#garder=${encodeURIComponent(JSON.stringify({ a: 1 }))}`), { a: 1 });
	assert.equal(readCaptureHash('#autre'), null);
	assert.equal(readCaptureHash('#garder=%E0%A4%A'), null);
});

test('only pages that declare a product get the button', () => {
	assert.equal(declaresProduct(page({})), false);
	assert.equal(declaresProduct(page({ meta: { 'og:type': 'website' } })), false);
	assert.equal(declaresProduct(page({ meta: { 'og:type': 'og:product' } })), true);
	assert.equal(declaresProduct(page({ meta: { 'product:price:amount': '10' } })), true);
	assert.equal(declaresProduct(page({ itemprop: { price: '10', priceCurrency: '' } })), true);
	assert.equal(declaresProduct(page({ jsonLd: [JSON.stringify({ '@type': 'Product', name: 'x' })] })), true);
});

test('a remote image waits for the app, a picture replaces it', () => {
	const incoming = readIncoming({ url: 'https://a.fr/p', title: 'T', imageUrl: 'https://cdn.fr/a.jpg' })!;
	assert.equal(readIncoming({ url: 'https://a.fr/p', title: 'T', imageUrl: 'http://cdn.fr/a.jpg' })!.imageUrl, '');
	const { list } = addWish([], incoming, '2026-11-01', 'a');
	assert.equal(list[0]!.imageUrl, 'https://cdn.fr/a.jpg');
	const done = patchWish(list, 'a', { image: 'data:image/jpeg;base64,AAAA' }, '2026-11-02')[0]!;
	assert.deepEqual([done.image, done.imageUrl], ['data:image/jpeg;base64,AAAA', undefined]);
	assert.equal(patchWish(list, 'a', { image: '' }, '2026-11-02')[0]!.imageUrl, undefined);
	assert.equal(patchWish(list, 'a', { image: 'https://evil/x' }, '2026-11-02')[0]!.imageUrl, 'https://cdn.fr/a.jpg');
});

test('the user script is bound to the app and only talks to it', () => {
	const script = wishUserScript('http://localhost:5173', 'tok"en', 'export function parseProduct(raw) { return raw; }');
	assert.match(script, /@connect\s+localhost/);
	assert.doesNotMatch(script, /@connect\s+\*/);
	assert.match(script, /@grant\s+GM_xmlhttpRequest/);
	assert.doesNotMatch(script, /@grant\s+none/);
	assert.match(script, /@exclude\s+http:\/\/localhost:5173\/\*/);
	assert.ok(script.includes(JSON.stringify('tok"en')));
	assert.doesNotMatch(script, /export function/);
});
