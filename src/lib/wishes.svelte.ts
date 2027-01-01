import { LOCAL_HEADERS, describeFailure, fetchLocal, serverError } from './localApi';
import type { Wish } from './wishes';

/** Wishes in the browser (#404): the list lives in the vault, the local server is its only writer. */

export const wishState = $state({ wishes: [] as Wish[], loaded: false, error: '', token: '' });

async function post(path: string, payload: Record<string, unknown>): Promise<boolean> {
	wishState.error = '';
	try {
		const res = await fetch(`/__envies/${path}`, { method: 'POST', headers: { ...LOCAL_HEADERS, 'content-type': 'application/json' }, cache: 'no-store', body: JSON.stringify(payload) });
		const body = (await res.json().catch(() => ({}))) as { wishes?: Wish[]; error?: unknown; message?: unknown };
		if (!res.ok) throw new Error(serverError(body, res.status));
		if (body.wishes) wishState.wishes = body.wishes;
		return true;
	} catch (e) {
		wishState.error = describeFailure(e);
		return false;
	}
}

export async function loadWishes(): Promise<void> {
	try {
		wishState.wishes = (await fetchLocal<{ wishes: Wish[] }>('/__envies/list')).wishes;
		void fillThumbnails();
	} catch (e) {
		wishState.error = describeFailure(e);
	} finally {
		wishState.loaded = true;
	}
}

/** Wishes saved with only an image address get their small picture here; a failure is not tried again. */
async function fillThumbnails(): Promise<void> {
	for (const wish of wishState.wishes.filter((w) => w.imageUrl && !w.image)) await post('update', { id: wish.id, patch: { image: await fetchWishThumbnail(wish.imageUrl!) } });
}

/** Opens the install link in a new tab, where Tampermonkey takes over. */
export async function installWishScript(): Promise<void> {
	const tab = window.open('', '_blank');
	try {
		const res = await fetch('/__envies/ticket', { method: 'POST', headers: LOCAL_HEADERS, cache: 'no-store' });
		const body = (await res.json()) as { url?: string; error?: unknown; message?: unknown };
		if (!res.ok || !body.url) throw new Error(serverError(body, res.status));
		if (tab) tab.location.href = body.url;
		else window.open(body.url, '_blank');
	} catch (e) {
		tab?.close();
		wishState.error = describeFailure(e);
	}
}

export async function loadWishToken(): Promise<void> {
	if (wishState.token) return;
	try {
		wishState.token = (await fetchLocal<{ token: string }>('/__envies/token')).token;
	} catch (e) {
		wishState.error = describeFailure(e);
	}
}

export const updateWish = (id: string, patch: Record<string, unknown>): Promise<boolean> => post('update', { id, patch });
export const addManualWish = (url: string, title: string, price: number | null, currency = 'EUR', image = ''): Promise<boolean> => post('add', { url, title, price, currency, image });

const THUMB_WIDTH = 360;

/** The product image as a small inline picture, or '' when the shop does not give it. */
export async function fetchWishThumbnail(url: string): Promise<string> {
	if (!url) return '';
	try {
		const res = await fetch('/__envies/image', { method: 'POST', headers: { ...LOCAL_HEADERS, 'content-type': 'application/json' }, cache: 'no-store', body: JSON.stringify({ url }) });
		if (!res.ok) return '';
		const bitmap = await createImageBitmap(await res.blob());
		const scale = Math.min(1, THUMB_WIDTH / bitmap.width);
		const canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.round(bitmap.width * scale));
		canvas.height = Math.max(1, Math.round(bitmap.height * scale));
		const context = canvas.getContext('2d');
		if (!context) return '';
		context.fillStyle = '#fff';
		context.fillRect(0, 0, canvas.width, canvas.height);
		context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
		return canvas.toDataURL('image/jpeg', 0.78);
	} catch {
		return '';
	}
}
export const removeWish = (id: string): Promise<boolean> => post('remove', { id });
