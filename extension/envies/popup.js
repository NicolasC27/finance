import { parsePrice, parseProduct } from './parse.js';

const api = globalThis.browser ?? globalThis.chrome;
const $ = (id) => document.getElementById(id);
const THUMB_WIDTH = 360;

let config = { address: 'https://budget.maison', token: '' };
let product = null;
let thumbnail = '';

const say = (text) => ($('status').textContent = text);

async function loadStored() {
	const stored = await api.storage.local.get(['config', 'pending']);
	if (stored.config) config = stored.config;
	return stored.pending ?? [];
}

async function send(wish) {
	const res = await fetch(`${config.address}/__envies/push`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-budget-envies': config.token }, body: JSON.stringify(wish) });
	if (res.status === 403) throw new Error('refused');
	if (!res.ok) throw new Error('error');
	return res.json();
}

async function flush(pending) {
	const left = [];
	for (const wish of pending) {
		try {
			await send(wish);
		} catch {
			left.push(wish);
		}
	}
	await api.storage.local.set({ pending: left });
	return pending.length - left.length;
}

function crop(capture, box, viewport) {
	return new Promise((resolve) => {
		const image = new Image();
		image.onload = () => {
			const ratio = image.naturalWidth / viewport.w;
			const area = box ?? { x: viewport.w * 0.15, y: 0, w: viewport.w * 0.7, h: viewport.h };
			const scale = Math.min(1, THUMB_WIDTH / (area.w * ratio));
			const canvas = document.createElement('canvas');
			canvas.width = Math.max(1, Math.round(area.w * ratio * scale));
			canvas.height = Math.max(1, Math.round(area.h * ratio * scale));
			canvas.getContext('2d').drawImage(image, area.x * ratio, area.y * ratio, area.w * ratio, area.h * ratio, 0, 0, canvas.width, canvas.height);
			resolve(canvas.toDataURL('image/jpeg', 0.78));
		};
		image.onerror = () => resolve('');
		image.src = capture;
	});
}

async function readPage() {
	const [tab] = await api.tabs.query({ active: true, currentWindow: true });
	if (!tab?.id || !/^https?:/.test(tab.url ?? '')) throw new Error('page');
	const [injected] = await api.scripting.executeScript({ target: { tabId: tab.id }, files: ['collect.js'] });
	const raw = injected.result;
	product = parseProduct(raw);
	$('title').value = product.title;
	$('price').value = product.price === null ? '' : String(product.price).replace('.', ',');
	$('currency').textContent = product.currency === 'EUR' ? '€' : product.currency;
	$('site').textContent = product.site;
	try {
		thumbnail = await crop(await api.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 85 }), raw.image, raw.viewport);
	} catch {
		thumbnail = '';
	}
	$('thumb').hidden = !thumbnail;
	if (thumbnail) $('thumb').src = thumbnail;
	$('save').hidden = false;
}

async function saveWish() {
	const title = $('title').value.trim();
	if (!title) return say('Donne-lui un nom.');
	const wish = { url: product.url, title, price: parsePrice($('price').value), currency: product.currency, image: thumbnail };
	$('send').disabled = true;
	try {
		const result = await send(wish);
		say(result.updated ? 'Déjà dans tes envies : prix mis à jour.' : 'Gardé dans tes envies.');
		setTimeout(() => window.close(), 900);
	} catch (e) {
		$('send').disabled = false;
		if (e.message === 'refused') return say('Jeton refusé : recopie-le depuis la page Envies.');
		const { pending = [] } = await api.storage.local.get('pending');
		await api.storage.local.set({ pending: [...pending, wish] });
		say('App éteinte : gardé ici, envoyé à la prochaine ouverture.');
		setTimeout(() => window.close(), 1500);
	}
}

function showSetup() {
	$('save').hidden = true;
	$('setup').hidden = false;
	$('address').value = config.address;
	$('token').value = config.token;
}

async function connect(e) {
	e.preventDefault();
	const address = $('address').value.trim().replace(/\/$/, '');
	const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(address);
	const home = /^https:\/\/[a-z0-9-]+\.maison$/.test(address);
	if (!local && !home) return say('Adresse acceptée : http://localhost ou https://<nom>.maison.');
	const granted = await api.permissions.request({ origins: home ? [`${address}/*`] : ['http://localhost/*', 'http://127.0.0.1/*'] });
	if (!granted) return say('Autorise l’accès à ton app locale pour continuer.');
	config = { address, token: $('token').value.trim() };
	await api.storage.local.set({ config });
	$('setup').hidden = true;
	await start();
}

async function start() {
	say('');
	const pending = await loadStored();
	if (!config.token) return showSetup();
	const sent = pending.length ? await flush(pending) : 0;
	if (sent) say(`${sent} envie${sent > 1 ? 's' : ''} en attente envoyée${sent > 1 ? 's' : ''}.`);
	try {
		await readPage();
	} catch {
		say('Ouvre une page produit, puis clique à nouveau.');
	}
}

$('send').addEventListener('click', saveWish);
$('setup').addEventListener('submit', connect);
$('settings').addEventListener('click', showSetup);
void start();
