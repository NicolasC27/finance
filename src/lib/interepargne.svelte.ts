import { LOCAL_HEADERS, describeFailure, serverError } from './localApi';
import type { InterepargneStatus } from './interepargne';
import { interepargneNotice, interepargneSituation } from './interepargneNotice';
import { natixisState, saveNatixisNotice, saveNatixisSnapshot } from './natixisHoldings.svelte';

/**
 * Natixis Interépargne in the browser (#447): what the Tampermonkey script sent to the local
 * server (kept in the vault), read again when the Patrimoine page is shown or gets the focus back,
 * and the install link of the script.
 */

export const interepargneState = $state({ status: { reads: {} } as InterepargneStatus, loaded: false, error: '', /** Valuation day of the read the card was last updated from, '' when none was applied in this session. */ applied: '' });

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

/**
 * Updates the savings card from the newest read (#448) when it is newer than what the card holds:
 * a read sent after the last import replaces it, an older one never does. True when applied.
 */
export async function applyInterepargne(): Promise<boolean> {
	const read = await call<{ at: string | null; data: unknown }>('/__interepargne/savings');
	if (!read.at) return false;
	const sentAt = Date.parse(read.at);
	if (!Number.isFinite(sentAt) || sentAt <= (natixisState.holdings?.importedAt ?? 0)) return false;
	const notice = interepargneNotice(read.data);
	if (!notice) return false;
	saveNatixisNotice(notice);
	const situation = interepargneSituation(read.data);
	if (situation && situation.date >= (natixisState.snapshot?.date ?? '')) saveNatixisSnapshot(situation);
	interepargneState.applied = notice.valuedAt;
	return true;
}

export async function loadInterepargne(): Promise<void> {
	try {
		interepargneState.status = await call<InterepargneStatus>('/__interepargne/status');
		if (interepargneState.status.reads.savings) await applyInterepargne();
		interepargneState.error = '';
	} catch (e) {
		interepargneState.error = e instanceof Error ? e.message : String(e);
	} finally {
		interepargneState.loaded = true;
	}
}

/** Opens the install link of the script (Tampermonkey offers to install it). */
export async function installInterepargneScript(): Promise<void> {
	const tab = window.open('', '_blank');
	try {
		const { url } = await call<{ url: string }>('/__interepargne/ticket', { method: 'POST' });
		if (tab) tab.location.href = url;
		else window.open(url, '_blank');
	} catch (e) {
		tab?.close();
		interepargneState.error = e instanceof Error ? e.message : String(e);
	}
}
