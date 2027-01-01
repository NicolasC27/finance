import { LOCAL_HEADERS } from './localApi';
import type { GiftCard } from './swileOrders';

/**
 * Gift card codes of the Swile shop orders (#276): the local server reads them from the e-ticket in
 * the vault when the culture block shows; they stay in this tab's memory, never written anywhere.
 * `null` once read without a code (another layout), absent while not read.
 */
export const giftCards = $state<Record<string, GiftCard | null>>({});

const reading = new Set<string>();

export async function readGiftCard(name: string): Promise<void> {
	if (name in giftCards || reading.has(name)) return;
	reading.add(name);
	try {
		const res = await fetch(`/__data/gift-card?nom=${encodeURIComponent(name)}`, { headers: LOCAL_HEADERS, cache: 'no-store' });
		if (res.ok) giftCards[name] = ((await res.json()) as { card: GiftCard | null }).card;
	} catch {
		giftCards[name] = null;
	} finally {
		reading.delete(name);
	}
}

/** Opens a PDF of the vault in a new tab; false when it is not there. */
export async function openVaultPdf(name: string): Promise<boolean> {
	const res = await fetch(`/__data/documents?nom=${encodeURIComponent(name)}`, { headers: LOCAL_HEADERS, cache: 'no-store' }).catch(() => null);
	if (!res?.ok) return false;
	const url = URL.createObjectURL(await res.blob());
	window.open(url, '_blank', 'noopener');
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
	return true;
}
