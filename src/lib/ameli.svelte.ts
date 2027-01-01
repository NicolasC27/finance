import { LOCAL_HEADERS, describeFailure, serverError } from './localApi';
import { emptyAmeli, type AmeliData, type AmeliPayment } from './ameli';
import { openDocView } from './docViewer.svelte';
import { formatDateShort, formatEUR } from './sensitiveFormat';

/**
 * ameli in the browser (#284): the payments the Tampermonkey script sent to the local server (kept
 * in the vault), read again when the page is shown or gets the focus back, and the install link
 * of the script.
 */

export const AMELI_PAYMENTS_URL = 'https://assure.ameli.fr/PortailAS/appmanager/PortailAS/assure?_nfpb=true&_pageLabel=as_paiements_page';
/** Opening ameli with this mark makes the script send at once (otherwise at most every 6 hours). */
export const AMELI_SEND_NOW_URL = `${AMELI_PAYMENTS_URL}&budget=1`;
/** Same, for the whole history ameli keeps (the first send of the script does it by itself). */
export const AMELI_SEND_ALL_URL = `${AMELI_PAYMENTS_URL}&budget=all`;

export const ameliState = $state({ data: emptyAmeli() as AmeliData, loaded: false, error: '' });

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
	let res: Response;
	try {
		res = await fetch(path, { ...init, headers: { ...LOCAL_HEADERS, 'content-type': 'application/json' }, cache: 'no-store' });
	} catch (e) {
		throw new Error(describeFailure(e));
	}
	const body = (await res.json().catch(() => ({}))) as T & { error?: unknown };
	if (!res.ok) throw new Error(serverError(body, res.status));
	return body;
}

export async function loadAmeli(): Promise<void> {
	try {
		ameliState.data = await call<AmeliData>('/__ameli/payments');
		ameliState.error = '';
	} catch (e) {
		ameliState.error = e instanceof Error ? e.message : String(e);
	} finally {
		ameliState.loaded = true;
	}
}

/** Opens the PDF statement of a payment from the vault. */
export function openAmeliPdf(p: AmeliPayment): void {
	if (!p.pdf) return;
	void openDocView(`Décompte ameli · ${formatDateShort(p.date)} · ${formatEUR(p.amount)}`, async () => {
		const res = await fetch(`/__data/documents?nom=${encodeURIComponent(p.pdf!)}`, { headers: LOCAL_HEADERS, cache: 'no-store' });
		return res.ok ? res.blob() : null;
	}, 'Décompte introuvable dans le coffre : rouvre ameli pour le renvoyer.', { href: AMELI_PAYMENTS_URL, label: 'Ouvrir ameli ↗' });
}

/** Opens the install link of the script (Tampermonkey offers to install it). */
export async function installAmeliScript(): Promise<void> {
	const tab = window.open('', '_blank');
	try {
		const { url } = await call<{ url: string }>('/__ameli/ticket', { method: 'POST' });
		if (tab) tab.location.href = url;
		else window.open(url, '_blank');
	} catch (e) {
		tab?.close();
		ameliState.error = e instanceof Error ? e.message : String(e);
	}
}
