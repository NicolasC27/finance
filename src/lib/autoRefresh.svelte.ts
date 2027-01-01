import {
	SOURCE_IDS,
	SOURCE_ROUTES,
	bankReadAllowed,
	documentLabels,
	dueSources,
	luccaKnown,
	luccaNews,
	mergeOutcomes,
	newsOf,
	nextDelay,
	notificationOf,
	parsePrefs,
	parseRunMemory,
	readSources,
	shortNews,
	swileKnown,
	swileNews,
	toldAfter,
	wawashiCredits,
	wawashiKnown,
	type NewsTarget,
	type NotificationContent,
	type RunMemory,
	type SourceId,
	type SourceOutcome
} from './autoRefresh';
import { anyValid, bankState, commitBankSync, dueForAutoSync, loadBankStatus, sessionValid, syncBank } from './bank.svelte';
import { isConnected, openConnector, readConnector, type ConnectorId } from './connectors.svelte';
import { signedAmount } from './data';
import { cleanLabel, isPrivate, truncateLabel } from './format';
import { infoPortageState, syncInfoPortage } from './infoportage.svelte';
import { krakenLedgerState, ledgerNeedsFullResync } from './krakenLedger.svelte';
import { hasGrdfCredentials, hasLinkyToken, linkyState, syncCurve, syncGas, syncLinky } from './linky.svelte';
import { LOCAL_HEADERS, describeFailure } from './localApi';
import { luccaIsStale, luccaState } from './lucca.svelte';
import { isRouteEnabled } from './modules.svelte';
import { portageState } from './portage.svelte';
import { navigate, route } from './router.svelte';
import { persistJson } from './storage';
import { previewImport, txState } from './store.svelte';
import { swileIsStale, swileState } from './swile.svelte';
import { REAL_SPACE } from './testBuild';
import type { Transaction } from './types';
import { showToast, uiState } from './ui.svelte';
import { wawashiIsStale, wawashiState } from './wawashi.svelte';
import { getAssets, krakenState, refreshBalances, refreshPrices, syncLedgerFromApi } from './wealth.svelte';

/**
 * Automatic updates (#473), app side: while the app is open in a tab, every connected source is
 * read again on a 30-minute cycle through the same functions as its page, each behind its own guard
 * (the bank at most every 6 hours, Swile, Wawashi and Lucca once their last read is stale, the
 * meters once a day). One run at a time, the sources side by side so a failing one stops nothing;
 * no run while offline; one catch-up run when the tab wakes up. A run that brings something worth
 * telling shows a toast when the app is being looked at; otherwise it joins what waits to be told,
 * shown as one system notification (when the owner asked for them) and as a toast on return. With
 * several tabs open, only one runs the cycle. Weather, Miele and the Maison readings keep their own
 * timers; ameli and Interépargne are pushed by the browser scripts.
 *
 * A test app (another database than the real one) shares the keyring of the real app: a run there
 * would read the real accounts into the test data and spend the bank's daily reads. So nothing
 * starts by itself on a test app, and the button leaves the bank out.
 */

const PREFS_KEY = 'budget:auto-refresh';
const RUN_KEY = 'budget:auto-refresh-run';
/** Shortest wait before a look: after the start-up (the pages read first) and between two tries. */
const MIN_WAIT_MS = 60_000;
/** One tab at a time runs the cycle (Web Locks). */
const LOCK_NAME = 'budget-auto-refresh';
const NOTIFICATION_TAG = 'budget-auto-refresh';
/** Longest bank label named in a notification. */
const LABEL_MAX = 28;

export type NotificationState = NotificationPermission | 'unsupported';

function readStored(key: string): unknown {
	try {
		const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
		return raw ? JSON.parse(raw) : null;
	} catch {
		return null;
	}
}

function permissionNow(): NotificationState {
	return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

const prefs = parsePrefs(readStored(PREFS_KEY));
const memory: RunMemory = parseRunMemory(readStored(RUN_KEY));

/** What the pages read: a few flags and the last run. A timer tick alone never writes here. */
export const autoRefreshState = $state({
	enabled: prefs.enabled,
	notify: prefs.notify,
	permission: permissionNow(),
	running: false,
	/** Another tab of the app runs the cycle. */
	standby: false,
	/** Test app (not the real database): no automatic run, never the bank. */
	sandbox: false,
	last: memory.last
});

let timer: ReturnType<typeof setTimeout> | null = null;
let leading = false;
/** Database the local server opens (REAL_SPACE for the real data); null until it answered. */
let space: string | null = null;

/** News of the runs the owner has not seen yet (tab hidden), merged. */
let unseen: SourceOutcome[] = [];
let shown: Notification | null = null;
/** InfoPortage imports already told: the app's own 30-minute import may bring them between two runs. */
let importsSeen = infoPortageState.imported.join('\n');

/** Asks the local server which database it opens; without such a server (static hosting) there is no test data to protect. */
async function learnSpace(): Promise<void> {
	try {
		const res = await fetch('/__dev/test-build', { headers: LOCAL_HEADERS, cache: 'no-store' });
		const body = res.ok ? ((await res.json()) as { space?: unknown }) : {};
		space = typeof body.space === 'string' ? body.space : REAL_SPACE;
	} catch {
		space = null;
	}
	autoRefreshState.sandbox = space !== null && space !== REAL_SPACE;
}

type Reader = (manual: boolean) => Promise<SourceOutcome | null>;
type PortageAccount = 'swile' | 'wawashi' | 'lucca';

const STALE: Record<PortageAccount, () => boolean> = { swile: swileIsStale, wawashi: wawashiIsStale, lucca: luccaIsStale };
const READING: Record<PortageAccount, () => boolean> = { swile: () => swileState.syncing, wawashi: () => wawashiState.syncing, lucca: () => luccaState.syncing };

const bankCredit = (tx: Transaction) => ({ label: `Crédit reçu · ${truncateLabel(cleanLabel(tx.remittance_information), LABEL_MAX)}`, amount: signedAmount(tx) });

/**
 * The bank, only when the cycle read it more than 6 hours ago and its own guard allows an automatic
 * read too (6 hours since any read, kept across reloads). The new operations wait for their review
 * on Transactions; a read that brings nothing new is settled here, so the next one is not held back
 * until that page opens.
 */
async function readBank(): Promise<SourceOutcome | null> {
	await loadBankStatus();
	if (!bankState.app || !bankState.sessions.length) return null;
	const expired = bankState.sessions.filter((s) => !sessionValid(s)).map((s) => s.aspsp.replace(/\s+Banque$/i, ''));
	const asking = expired.length ? { signIn: true, who: expired.join(' et ') } : {};
	if (!anyValid(bankState.sessions)) return { source: 'bank', state: 'failed', ...asking };
	if (!bankReadAllowed(memory.bankReadAt, Date.now()) || !dueForAutoSync()) return null;
	memory.bankReadAt = Date.now();
	let fresh: Transaction[] = [];
	const read = await syncBank(false, new Date(), (txs) => {
		fresh = previewImport(txs).fresh;
	});
	if (read === null) return { source: 'bank', state: 'failed', error: bankState.error, ...asking };
	const waiting = bankState.pending;
	const unread = waiting?.failed ?? [];
	if (waiting && !fresh.length) {
		bankState.pending = null;
		commitBankSync(waiting.mark);
	}
	return {
		source: 'bank',
		state: unread.length ? 'failed' : 'ok',
		operations: fresh.length,
		credits: fresh.filter((tx) => tx.credit_debit_indicator === 'CRDT').map(bankCredit),
		...(unread.length ? { error: unread.join(' · ') } : {}),
		...asking
	};
}

/**
 * Swile, Wawashi or Lucca through the read of its card (« Tout relire »): automatically only once
 * its last read is stale, at once when the owner asks; left alone while a page is reading it. What
 * it brought is told by comparing the portage data before and after.
 */
async function readPortageAccount(id: PortageAccount, manual: boolean): Promise<SourceOutcome | null> {
	if (!isRouteEnabled('/portage') || !isConnected(id) || READING[id]()) return null;
	if (!manual && !STALE[id]()) return null;
	const before = portageState.data;
	const known = { swile: swileKnown(before), wawashi: wawashiKnown(before), lucca: luccaKnown(before) };
	const result = await readConnector(id);
	if (result.state === 'error') return { source: id, state: 'failed', error: result.text, ...(isConnected(id) ? {} : { signIn: true }) };
	const after = portageState.data;
	if (id === 'swile') return { source: id, state: 'ok', ...swileNews(known.swile, after, swileState.last?.added ?? 0) };
	if (id === 'wawashi') return { source: id, state: 'ok', credits: wawashiCredits(known.wawashi, after) };
	return { source: id, state: 'ok', ...luccaNews(known.lucca, after) };
}

/**
 * InfoPortage: the server's last check (a portal read right now when the owner asks) and the
 * documents imported since the last run. Left alone while the app's own import is under way; a
 * status that did not change means the call itself failed.
 */
async function readInfoPortage(manual: boolean): Promise<SourceOutcome | null> {
	if (!isRouteEnabled('/portage') || !isConnected('infoportage') || infoPortageState.syncing) return null;
	const previous = infoPortageState.status;
	if (manual) await readConnector('infoportage');
	else await syncInfoPortage();
	const imported = infoPortageState.imported.join('\n');
	const documents = imported === importsSeen ? [] : documentLabels(infoPortageState.imported);
	importsSeen = imported;
	const status = infoPortageState.status;
	const error = status !== previous ? (status?.error ?? '') : infoPortageState.error || 'lecture impossible';
	if (!error) return { source: 'infoportage', state: 'ok', documents };
	const refused = !isConnected('infoportage') || status?.code === 'credentials';
	return { source: 'infoportage', state: 'failed', error, documents, ...(refused ? { signIn: true } : {}) };
}

/** Kraken: prices, then with API keys the balances and the ledger since its last sync (never a first full history). */
async function readCrypto(): Promise<SourceOutcome | null> {
	if (!isRouteEnabled('/patrimoine') && !isRouteEnabled('/crypto')) return null;
	if (!krakenState.hasKeys && !getAssets().length) return null;
	await refreshPrices();
	if (!krakenState.hasKeys) return krakenState.priceStatus === 'ok' ? { source: 'crypto', state: 'ok' } : { source: 'crypto', state: 'failed', error: krakenState.priceError };
	const balances = await refreshBalances();
	if (!balances.ok) return { source: 'crypto', state: 'failed', error: balances.error ?? '' };
	const from = krakenLedgerState.ledger.apiSyncedFrom;
	const moved = from && !ledgerNeedsFullResync() ? (await syncLedgerFromApi(from)).transactions : 0;
	return { source: 'crypto', state: 'ok', operations: moved };
}

/** Linky and Gazpar, as the Énergie page asks them when it opens: each reads once a day at most. */
async function readEnergy(): Promise<SourceOutcome | null> {
	if (!isRouteEnabled('/energie') || (!hasLinkyToken() && !hasGrdfCredentials())) return null;
	await Promise.all([syncLinky(), syncGas(), syncCurve()]);
	const refused = [linkyState.failure === 'token' || linkyState.failure === 'no-token' ? 'Enedis' : '', linkyState.gasFailure === 'credentials' || linkyState.gasFailure === 'no-credentials' ? 'GRDF' : ''].filter(Boolean);
	const error = [linkyState.failure ? linkyState.error : '', linkyState.gasFailure ? linkyState.gasError : ''].filter(Boolean).join(' · ');
	if (!linkyState.failure && !linkyState.gasFailure) return { source: 'energy', state: 'ok' };
	return { source: 'energy', state: 'failed', error, ...(refused.length ? { signIn: true, who: refused.join(' et ') } : {}) };
}

const READERS: Record<SourceId, Reader> = {
	bank: readBank,
	swile: (manual) => readPortageAccount('swile', manual),
	wawashi: (manual) => readPortageAccount('wawashi', manual),
	lucca: (manual) => readPortageAccount('lucca', manual),
	infoportage: readInfoPortage,
	crypto: readCrypto,
	energy: readEnergy
};

const lookingAtApp = (): boolean => document.visibilityState === 'visible' && document.hasFocus();

const isConnector = (id: SourceId): id is ConnectorId => id === 'swile' || id === 'wawashi' || id === 'lucca' || id === 'infoportage';

/** Where a piece of news is read: the sign-in of an account to sign in again, else the page of the source. */
function openTarget(target: NewsTarget): void {
	if (target.signIn && isConnector(target.source)) {
		openConnector(target.source);
		return;
	}
	if (target.signIn && target.source === 'bank') {
		uiState.importPanelOpen = true;
		return;
	}
	const to = SOURCE_ROUTES[target.source];
	if (target.signIn && isRouteEnabled(to)) uiState.pageSettingsFor = to;
	navigate(isRouteEnabled(to) ? to : '/');
}

/** The news in the app's own toast, « Voir » going where the most pressing one is read; none when all of it is on the page in view (that page tells it itself). */
function toast(news: readonly SourceOutcome[]): void {
	if (news.every((o) => SOURCE_ROUTES[o.source] === route.path)) return;
	const content = notificationOf(news, isPrivate());
	const text = shortNews(news, isPrivate());
	if (content && text) showToast(text, 'Voir', () => openTarget(content.target));
}

/** One system notification at a time: the new one replaces the one still on screen. A click brings the app forward, on `target` when there is one. */
function notify(content: Pick<NotificationContent, 'title' | 'body'>, target: NewsTarget | null): void {
	shown?.close();
	shown = null;
	try {
		const n = new Notification(content.title, { body: content.body, tag: NOTIFICATION_TAG });
		n.onclick = () => {
			unseen = [];
			n.close();
			window.focus();
			if (target) openTarget(target);
		};
		shown = n;
	} catch {
		return;
	}
}

/** Tells the news of a run: a toast when the app is being looked at, else kept for the return and notified when asked for. */
function announce(news: readonly SourceOutcome[]): void {
	if (!news.length) return;
	if (lookingAtApp()) {
		toast(news);
		return;
	}
	unseen = mergeOutcomes(unseen, news);
	autoRefreshState.permission = permissionNow();
	if (!autoRefreshState.notify || autoRefreshState.permission !== 'granted') return;
	const content = notificationOf(unseen, isPrivate());
	if (content) notify(content, content.target);
}

/** Back on the tab: what the runs brought meanwhile, once. */
function welcomeBack(): void {
	shown?.close();
	shown = null;
	if (!unseen.length) return;
	toast(unseen);
	unseen = [];
}

/**
 * Looks at the sources that are due (all of them when the owner asks); nothing while a run is under
 * way, offline, before the data is loaded or before the server said which database it opens. On a
 * test app: only when the owner asks, and never the bank.
 */
async function run(manual: boolean): Promise<void> {
	if (autoRefreshState.running || !txState.loaded || navigator.onLine === false) return;
	if (space === null || (autoRefreshState.sandbox && !manual)) return;
	const wanted = manual ? SOURCE_IDS : dueSources(memory.checked, Date.now());
	const looked = autoRefreshState.sandbox ? wanted.filter((id) => id !== 'bank') : wanted;
	if (!looked.length) return;
	autoRefreshState.running = true;
	try {
		const outcomes = await readSources(looked, (id) => READERS[id](manual), describeFailure);
		const at = Date.now();
		for (const id of looked) memory.checked[id] = at;
		const news = newsOf(outcomes, memory.signIn);
		memory.signIn = toldAfter(memory.signIn, looked, outcomes);
		memory.last = { at, outcomes };
		persistJson(RUN_KEY, memory);
		autoRefreshState.last = memory.last;
		announce(news);
	} finally {
		autoRefreshState.running = false;
	}
}

function arm(): void {
	if (timer) clearTimeout(timer);
	timer = null;
	if (!leading || !autoRefreshState.enabled || autoRefreshState.sandbox) return;
	timer = setTimeout(() => void tick(), nextDelay(memory.checked, Date.now(), MIN_WAIT_MS));
}

async function tick(): Promise<void> {
	if (space === null) await learnSpace();
	await run(false);
	arm();
}

/** The tab is shown again or the network is back: one run when something is due. */
function wake(): void {
	if (document.visibilityState === 'visible') welcomeBack();
	if (leading && autoRefreshState.enabled && !autoRefreshState.sandbox && dueSources(memory.checked, Date.now()).length) void tick();
}

/** Runs `lead` once this tab is the one running the cycle (at once without Web Locks); the returned function gives the turn back. */
function whenLeading(lead: () => void): () => void {
	const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
	if (!locks) {
		lead();
		return () => undefined;
	}
	const waiting = new AbortController();
	let release = (): void => undefined;
	autoRefreshState.standby = true;
	locks
		.request(LOCK_NAME, { signal: waiting.signal }, () => {
			autoRefreshState.standby = false;
			lead();
			return new Promise<void>((resolve) => (release = resolve));
		})
		.catch(() => undefined);
	return () => {
		waiting.abort();
		release();
	};
}

/** Starts the cycle with the app (App.svelte); the returned function stops it. */
export function startAutoRefresh(): () => void {
	void learnSpace();
	const giveBack = whenLeading(() => {
		leading = true;
		arm();
	});
	document.addEventListener('visibilitychange', wake);
	window.addEventListener('focus', wake);
	window.addEventListener('online', wake);
	return () => {
		leading = false;
		arm();
		giveBack();
		document.removeEventListener('visibilitychange', wake);
		window.removeEventListener('focus', wake);
		window.removeEventListener('online', wake);
	};
}

function savePrefs(): void {
	persistJson(PREFS_KEY, { enabled: autoRefreshState.enabled, notify: autoRefreshState.notify });
}

/** Switches the automatic updates on or off and remembers it. */
export function setAutoRefresh(on: boolean): void {
	autoRefreshState.enabled = on;
	savePrefs();
	arm();
}

/**
 * Switches the notifications on or off. Switching them on is the only moment the browser is asked
 * for its permission; when it refuses they stay off and `permission` says why. Once on, one
 * notification says so: the owner sees what they look like and that the system lets them through.
 */
export async function setRefreshNotifications(on: boolean): Promise<void> {
	if (on && typeof Notification !== 'undefined' && Notification.permission === 'default') await Notification.requestPermission().catch(() => undefined);
	autoRefreshState.permission = permissionNow();
	autoRefreshState.notify = on && autoRefreshState.permission === 'granted';
	savePrefs();
	if (autoRefreshState.notify) notify({ title: 'Notifications activées', body: 'Une seule par mise à jour, et seulement quand il y a du nouveau.' }, null);
}

/** « Mettre à jour maintenant »: every connected source at once; the bank keeps its 6-hour guard. */
export async function refreshNow(): Promise<void> {
	if (space === null) await learnSpace();
	await run(true);
	arm();
}

/** Names of what the cycle reads here, in reading order (tooltip in Réglages); empty when nothing is connected. */
export function refreshedSources(): string[] {
	const portage = isRouteEnabled('/portage');
	return [
		anyValid(bankState.sessions) ? 'banque' : '',
		portage && isConnected('swile') ? 'Swile' : '',
		portage && isConnected('wawashi') ? 'Wawashi' : '',
		portage && isConnected('lucca') ? 'Lucca' : '',
		portage && isConnected('infoportage') ? 'InfoPortage' : '',
		(isRouteEnabled('/patrimoine') || isRouteEnabled('/crypto')) && (krakenState.hasKeys || getAssets().length) ? 'Kraken' : '',
		isRouteEnabled('/energie') && hasLinkyToken() ? 'Linky' : '',
		isRouteEnabled('/energie') && hasGrdfCredentials() ? 'Gazpar' : ''
	].filter(Boolean);
}
