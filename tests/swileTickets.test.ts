import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applySetCookies, ticketUrls } from '../server/swile';

test('order PDFs: the e-ticket comes before the invoice; an unexpected answer gives none', () => {
	const urls = ticketUrls([
		{ url: 'https://store-files.swile.co/invoice.pdf', type: 'invoice' },
		{ url: 'https://store-files.swile.co/ticket.pdf', type: 'ticket' },
		{ url: '', type: 'ticket' },
		{ type: 'ticket' }
	]);
	assert.deepEqual(urls, ['https://store-files.swile.co/ticket.pdf', 'https://store-files.swile.co/invoice.pdf']);
	assert.deepEqual(ticketUrls(null), []);
});

test('shop cookies: a host-only cookie cleared does not wipe the session cookie of the same name on the domain', () => {
	const signedIn = applySetCookies([], ['swile-shop=abc; path=/; expires=Fri, 05 Nov 2027 00:00:00 GMT; domain=.swile.co; secure; httponly', 'swile-shop.sig=def; path=/; domain=.swile.co'], Date.UTC(2026, 10, 4));
	const after = applySetCookies(signedIn, ['swile-shop=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure'], Date.UTC(2026, 10, 4));
	assert.deepEqual(after.map((c) => `${c.name}@${c.domain}=${c.value}`), ['swile-shop@swile.co=abc', 'swile-shop.sig@swile.co=def']);
	const cleared = applySetCookies(after, ['swile-shop=; Domain=.swile.co; Max-Age=0'], Date.UTC(2026, 10, 4));
	assert.deepEqual(cleared.map((c) => c.name), ['swile-shop.sig']);
});

test('order files named by kind: an e-ticket listed after the invoice never takes the invoice name', async () => {
	const { orderFileNames } = await import('../src/lib/swileOrders');
	const o = { date: '2026-10-01', code: 'ABC', id: '1' };
	assert.deepEqual(orderFileNames(o, ['ticket', 'invoice'], () => false), ['swile/commandes/2026-10-01-ABC.pdf', 'swile/commandes/2026-10-01-ABC-facture.pdf']);
	const old = new Set(['swile/commandes/2026-10-01-ABC.pdf']);
	assert.deepEqual(orderFileNames(o, ['ticket', 'invoice'], (n) => old.has(n)), ['swile/commandes/2026-10-01-ABC-billet.pdf', 'swile/commandes/2026-10-01-ABC-facture.pdf']);
	const both = new Set(['swile/commandes/2026-10-01-ABC.pdf', 'swile/commandes/2026-10-01-ABC-2.pdf']);
	assert.equal(orderFileNames(o, ['ticket', 'invoice'], (n) => both.has(n))[0], 'swile/commandes/2026-10-01-ABC.pdf');
});
