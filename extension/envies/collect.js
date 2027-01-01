/* Injected in the current tab on click: reads what the page declares about its product and where its main image is. */
(() => {
	const meta = {};
	for (const tag of document.querySelectorAll('meta[property], meta[name]')) {
		const key = (tag.getAttribute('property') || tag.getAttribute('name') || '').toLowerCase();
		if (key && !(key in meta)) meta[key] = tag.getAttribute('content') || '';
	}
	const jsonLd = [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent || '');
	const itemprop = (name) => {
		const el = document.querySelector(`[itemprop="${name}"]`);
		return el ? el.getAttribute('content') || el.textContent || '' : '';
	};
	const visible = (r) => r.width > 60 && r.height > 60 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
	const declared = meta['og:image'] || '';
	const images = [...document.images].map((img) => ({ img, rect: img.getBoundingClientRect() })).filter((i) => visible(i.rect));
	const score = (i) => i.rect.width * i.rect.height * (declared && (i.img.currentSrc || i.img.src) === declared ? 4 : 1);
	const best = images.sort((a, b) => score(b) - score(a))[0];
	const clip = (r) => {
		const x = Math.max(0, r.left);
		const y = Math.max(0, r.top);
		return { x, y, w: Math.min(innerWidth, r.right) - x, h: Math.min(innerHeight, r.bottom) - y };
	};
	return {
		url: location.href,
		title: document.title,
		h1: (document.querySelector('h1')?.textContent || '').trim().slice(0, 400),
		meta,
		jsonLd,
		itemprop: { price: itemprop('price'), priceCurrency: itemprop('priceCurrency') },
		image: best ? clip(best.rect) : null,
		viewport: { w: innerWidth, h: innerHeight }
	};
})();
