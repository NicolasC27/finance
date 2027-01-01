import { formatEUR } from './format';
import type { PortageData } from './portage';

/**
 * Automatic updates (#473), pure part: which connected sources are due given the last time each
 * was looked at, what a read brought in the owner's terms (a credit and what it is, new operations,
 * new expense reports, an account to sign in again), and the one grouped text a run is told with
 * (notification, toast, the line in Réglages). The app side (autoRefresh.svelte.ts) owns the timer
 * and calls the same sync functions as the pages.
 */

export type SourceId = 'bank' | 'swile' | 'wawashi' | 'lucca' | 'infoportage' | 'crypto' | 'energy';

export const SOURCE_IDS: readonly SourceId[] = ['bank', 'swile', 'wawashi', 'lucca', 'infoportage', 'crypto', 'energy'];

/** The whole app is looked at again this often while it is open. */
export const CYCLE_MS = 30 * 60_000;

/** PSD2 allows 4 reads a day without the user at the bank: one automatic read every 6 hours stays under it. */
export const BANK_PACE_MS = 6 * 3_600_000;

/**
 * Shortest time between two looks at a source. A look is not always a read: each sync function
 * keeps its own guard (the meters once a day, Swile, Wawashi and Lucca once their last read is
 * stale), and the bank is read only when `bankReadAllowed` and its own guard both agree.
 */
export const PACE_MS: Record<SourceId, number> = { bank: CYCLE_MS, swile: CYCLE_MS, wawashi: CYCLE_MS, lucca: CYCLE_MS, infoportage: CYCLE_MS, crypto: CYCLE_MS, energy: CYCLE_MS };

export const SOURCE_NAMES: Record<SourceId, string> = { bank: 'Banque', swile: 'Swile', wawashi: 'Wawashi', lucca: 'Lucca', infoportage: 'InfoPortage', crypto: 'Kraken', energy: 'Compteurs' };

/** Page a piece of news of each source is read on. */
export const SOURCE_ROUTES = { bank: '/transactions', swile: '/avantages', wawashi: '/avantages', lucca: '/portage', infoportage: '/portage', crypto: '/crypto', energy: '/energie' } as const satisfies Record<SourceId, string>;

/** Last time each source was looked at (ms). */
export type Marks = Partial<Record<SourceId, number>>;

/** Sources to look at now: never looked at, last look older than their pace, or dated in the future (clock set back). */
export function dueSources(marks: Marks, now: number, ids: readonly SourceId[] = SOURCE_IDS): SourceId[] {
	return ids.filter((id) => {
		const at = marks[id];
		return at === undefined || at > now || now - at >= PACE_MS[id];
	});
}

/**
 * Wait before the next look (ms): until the first source is due, never under `min` (a run that just
 * ended, a start-up) nor over one cycle. After a long sleep everything is due at once, so the app
 * catches up in a single run.
 */
export function nextDelay(marks: Marks, now: number, min: number, ids: readonly SourceId[] = SOURCE_IDS): number {
	const due = ids.map((id) => {
		const at = marks[id];
		return at === undefined || at > now ? now : at + PACE_MS[id];
	});
	return Math.min(CYCLE_MS, Math.max(min, Math.min(...due) - now));
}

/** The scheduler's own guard on the bank, on top of the bank's: one automatic read per BANK_PACE_MS, whatever the cycle. */
export function bankReadAllowed(lastReadAt: number | undefined, now: number): boolean {
	return lastReadAt === undefined || lastReadAt > now || now - lastReadAt >= BANK_PACE_MS;
}

export interface Credit {
	/** What was credited, as a sentence start: « Chèques culture crédités ». */
	label: string;
	amount: number;
}

/** What the read of one source brought. */
export interface SourceOutcome {
	source: SourceId;
	state: 'ok' | 'failed';
	/** New operations. */
	operations?: number;
	credits?: Credit[];
	/** New expense reports. */
	reports?: number;
	/** Documents imported (payslip, activity account…), by name. */
	documents?: string[];
	/** The account must be signed in again. */
	signIn?: boolean;
	/** Who to sign in again when it is not the source as a whole (one bank, one meter). */
	who?: string;
	error?: string;
}

/**
 * Reads the sources side by side, each failure kept to its own source (told by `describe`) so the
 * others are read all the same; a source that has nothing to say (not connected, read recently) is
 * left out.
 */
export async function readSources(ids: readonly SourceId[], read: (id: SourceId) => Promise<SourceOutcome | null>, describe: (e: unknown) => string = (e) => (e instanceof Error ? e.message : String(e))): Promise<SourceOutcome[]> {
	const safely = async (id: SourceId): Promise<SourceOutcome | null> => {
		try {
			return await read(id);
		} catch (e) {
			return { source: id, state: 'failed', error: describe(e) };
		}
	};
	return (await Promise.all(ids.map(safely))).filter((o): o is SourceOutcome => o !== null);
}

export interface AutoRefreshPrefs {
	/** Automatic updates while the app is open. */
	enabled: boolean;
	/** System notifications, asked for by the owner. */
	notify: boolean;
}

export const DEFAULT_PREFS: AutoRefreshPrefs = { enabled: true, notify: false };

/** Stored preferences, each field falling back to its default (nothing stored, older shape). */
export function parsePrefs(raw: unknown): AutoRefreshPrefs {
	const v = isRecord(raw) ? raw : {};
	return { enabled: typeof v.enabled === 'boolean' ? v.enabled : DEFAULT_PREFS.enabled, notify: typeof v.notify === 'boolean' ? v.notify : DEFAULT_PREFS.notify };
}

export interface LastRun {
	at: number;
	outcomes: SourceOutcome[];
}

export interface RunMemory {
	checked: Marks;
	/** Last time the cycle read the bank (ms). */
	bankReadAt?: number;
	/** Sources already told as « à reconnecter »: told once, until they read fine again. */
	signIn: SourceId[];
	last: LastRun | null;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isSource = (v: unknown): v is SourceId => typeof v === 'string' && (SOURCE_IDS as readonly string[]).includes(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

function parseOutcome(raw: unknown): SourceOutcome | null {
	if (!isRecord(raw) || !isSource(raw.source)) return null;
	const credits = Array.isArray(raw.credits) ? raw.credits.filter((c): c is Credit => isRecord(c) && typeof c.label === 'string' && typeof c.amount === 'number') : [];
	const documents = Array.isArray(raw.documents) ? raw.documents.filter((d): d is string => typeof d === 'string') : [];
	return {
		source: raw.source,
		state: raw.state === 'failed' ? 'failed' : 'ok',
		...(isCount(raw.operations) && raw.operations ? { operations: raw.operations } : {}),
		...(credits.length ? { credits } : {}),
		...(isCount(raw.reports) && raw.reports ? { reports: raw.reports } : {}),
		...(documents.length ? { documents } : {}),
		...(raw.signIn === true ? { signIn: true } : {}),
		...(typeof raw.who === 'string' && raw.who ? { who: raw.who } : {}),
		...(typeof raw.error === 'string' && raw.error ? { error: raw.error } : {})
	};
}

/** Stored memory of the runs; anything unreadable is forgotten (every source is then due). */
export function parseRunMemory(raw: unknown): RunMemory {
	const v = isRecord(raw) ? raw : {};
	const checked: Marks = {};
	if (isRecord(v.checked)) for (const id of SOURCE_IDS) if (isCount(v.checked[id])) checked[id] = v.checked[id];
	const last = isRecord(v.last) && isCount(v.last.at) && Array.isArray(v.last.outcomes) ? { at: v.last.at, outcomes: v.last.outcomes.map(parseOutcome).filter((o): o is SourceOutcome => o !== null) } : null;
	return { checked, ...(isCount(v.bankReadAt) ? { bankReadAt: v.bankReadAt } : {}), signIn: Array.isArray(v.signIn) ? v.signIn.filter(isSource) : [], last };
}

type SwileSide = Pick<PortageData, 'cheques' | 'swileSync'>;
type WawashiSide = Pick<PortageData, 'wawashi'>;
type LuccaSide = Pick<PortageData, 'notes' | 'luccaAt'>;

const LUCCA_PREFIX = 'lucca:';
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const monthOf = (key: string): string => MONTHS[Number(key.slice(5, 7)) - 1] ?? key;
const ofMonth = (key: string): string => (/^[aeiouyéèêh]/.test(monthOf(key)) ? `d’${monthOf(key)}` : `de ${monthOf(key)}`);
const mealKey = (c: { date: string; amount: number }): string => `meal:${c.date}:${c.amount}`;

/** Swile credits already known, null before the first read (nothing to compare with). */
export function swileKnown(data: SwileSide): string[] | null {
	if (!data.swileSync) return null;
	return [...data.cheques.credits.map((c) => c.id), ...(data.swileSync.credits ?? []).map(mealKey)];
}

/**
 * What a Swile read brought: culture vouchers and the month's meal vouchers credited, named as such,
 * and the other new operations (`added` is the count of new entries the read reported, credits included).
 */
export function swileNews(known: readonly string[] | null, data: SwileSide, added: number): { operations: number; credits: Credit[] } {
	if (!known) return { operations: 0, credits: [] };
	const seen = new Set(known);
	const culture = data.cheques.credits.filter((c) => !seen.has(c.id)).map((c) => ({ label: 'Chèques culture crédités', amount: c.montant }));
	const meals = (data.swileSync?.credits ?? []).filter((c) => !seen.has(mealKey(c))).map((c) => ({ label: 'Titres-restaurant crédités', amount: c.amount }));
	return { operations: Math.max(0, added - culture.length), credits: [...culture, ...meals] };
}

/** Wawashi refund transfers already known, null before the first read. */
export function wawashiKnown(data: WawashiSide): string[] | null {
	return data.wawashi ? data.wawashi.withdrawals.map((w) => w.id) : null;
}

/** Refund transfers a Wawashi read brought. */
export function wawashiCredits(known: readonly string[] | null, data: WawashiSide): Credit[] {
	if (!known) return [];
	const seen = new Set(known);
	return (data.wawashi?.withdrawals ?? []).filter((w) => !seen.has(w.id)).map((w) => ({ label: 'Remboursement Wawashi envoyé', amount: w.amount }));
}

const isPaid = (state: string | undefined): boolean => /pay/i.test(state ?? '');

/** Lucca claims already known with their state, null before the first read. */
export function luccaKnown(data: LuccaSide): Record<string, string> | null {
	if (!data.luccaAt) return null;
	return Object.fromEntries(data.notes.filter((n) => n.numero.startsWith(LUCCA_PREFIX)).map((n) => [n.numero, n.etat ?? '']));
}

/** What a Lucca read brought: claims that were not there, and the ones Lucca now says are paid. */
export function luccaNews(known: Readonly<Record<string, string>> | null, data: LuccaSide): { reports: number; credits: Credit[] } {
	if (!known) return { reports: 0, credits: [] };
	const claims = data.notes.filter((n) => n.numero.startsWith(LUCCA_PREFIX));
	return {
		reports: claims.filter((n) => !(n.numero in known)).length,
		credits: claims.filter((n) => isPaid(n.etat) && !isPaid(known[n.numero])).map((n) => ({ label: `Note de frais ${ofMonth(n.mois)} payée`, amount: n.total }))
	};
}

/** Names of the documents an InfoPortage import brought, without their figures: « Fiche de paie octobre 2026 ». */
export function documentLabels(summaries: readonly string[]): string[] {
	return summaries.filter((s) => /^(Fiche de paie|Note de frais|Compte d.activité) /.test(s) && !/déjà là|rien de nouveau/.test(s)).map((s) => s.split(' : ')[0]!);
}

/** Outcomes of several runs as one per source: counts added up, credits and documents joined, an account to sign in again kept, the latest state. */
export function mergeOutcomes(earlier: readonly SourceOutcome[], later: readonly SourceOutcome[]): SourceOutcome[] {
	const bySource = new Map<SourceId, SourceOutcome>();
	for (const o of [...earlier, ...later]) {
		const prev = bySource.get(o.source);
		if (!prev) {
			bySource.set(o.source, o);
			continue;
		}
		const operations = (prev.operations ?? 0) + (o.operations ?? 0);
		const reports = (prev.reports ?? 0) + (o.reports ?? 0);
		const credits = [...(prev.credits ?? []), ...(o.credits ?? [])];
		const documents = [...new Set([...(prev.documents ?? []), ...(o.documents ?? [])])];
		bySource.set(o.source, {
			source: o.source,
			state: o.state,
			...(operations ? { operations } : {}),
			...(credits.length ? { credits } : {}),
			...(reports ? { reports } : {}),
			...(documents.length ? { documents } : {}),
			...(o.signIn || prev.signIn ? { signIn: true } : {}),
			...(o.who ?? prev.who ? { who: o.who ?? prev.who } : {}),
			...(o.error ? { error: o.error } : {})
		});
	}
	return SOURCE_IDS.flatMap((id) => bySource.get(id) ?? []);
}

/** Something worth telling: new operations, a credit, new expense reports or documents, an account to sign in again. */
export function hasNews(o: SourceOutcome): boolean {
	return !!o.operations || !!o.credits?.length || !!o.reports || !!o.documents?.length || !!o.signIn;
}

/**
 * The news of a run, for the notification: an account already told as « à reconnecter » is not told
 * again, and a failure that asks for nothing is left out. Empty when nothing is worth telling.
 */
export function newsOf(outcomes: readonly SourceOutcome[], toldSignIn: readonly SourceId[]): SourceOutcome[] {
	return outcomes.map((o) => (o.signIn && toldSignIn.includes(o.source) ? { ...o, signIn: false } : o)).filter(hasNews);
}

/** Sources told as « à reconnecter » after a run: the ones asking for it, minus the ones read fine or no longer connected. */
export function toldAfter(told: readonly SourceId[], looked: readonly SourceId[], outcomes: readonly SourceOutcome[]): SourceId[] {
	const asking = new Set(outcomes.filter((o) => o.signIn).map((o) => o.source));
	return SOURCE_IDS.filter((id) => asking.has(id) || (told.includes(id) && !looked.includes(id)));
}

const plural = (n: number, one: string, many: string): string => `${n} ${n > 1 ? many : one}`;
const list = (names: readonly string[]): string => (names.length > 1 ? `${names.slice(0, -1).join(', ')} et ${names.at(-1)}` : (names[0] ?? ''));

/** Credits named one by one up to this many; the others are counted. */
const CREDITS_NAMED = 2;

interface Line {
	source: SourceId;
	text: string;
	signIn?: boolean;
}

/** One line per piece of news, most pressing first: accounts to sign in again, credits, operations, reports and documents. */
function newsLines(outcomes: readonly SourceOutcome[], hideAmounts: boolean): Line[] {
	const lines: Line[] = [];
	const asking = outcomes.filter((o) => o.signIn);
	if (asking.length) lines.push({ source: asking[0]!.source, text: `${list(asking.map((o) => o.who ?? SOURCE_NAMES[o.source]))} à reconnecter`, signIn: true });
	const credits = outcomes.flatMap((o) => (o.credits ?? []).map((c) => ({ source: o.source, credit: c }))).sort((a, b) => b.credit.amount - a.credit.amount);
	for (const { source, credit } of credits.slice(0, CREDITS_NAMED)) lines.push({ source, text: hideAmounts ? credit.label : `${credit.label} : ${formatEUR(credit.amount)}` });
	if (credits.length > CREDITS_NAMED) lines.push({ source: credits[CREDITS_NAMED]!.source, text: plural(credits.length - CREDITS_NAMED, 'autre crédit', 'autres crédits') });
	for (const o of outcomes) {
		if (!o.operations) continue;
		const text = o.source === 'bank' ? `${plural(o.operations, 'opération bancaire', 'opérations bancaires')} à valider` : `${plural(o.operations, 'opération', 'opérations')} ${SOURCE_NAMES[o.source]}`;
		lines.push({ source: o.source, text });
	}
	for (const o of outcomes) {
		if (o.reports) lines.push({ source: o.source, text: plural(o.reports, 'nouvelle note de frais', 'nouvelles notes de frais') });
		if (o.documents?.length) lines.push({ source: o.source, text: `${SOURCE_NAMES[o.source]} : ${o.documents.join(', ')}` });
	}
	return lines;
}

/** What a run brought on one line, failures included: « rien de nouveau » when it brought nothing. */
export function summaryOf(outcomes: readonly SourceOutcome[], hideAmounts: boolean): string {
	const failed = outcomes.filter((o) => o.state === 'failed' && !o.signIn).map((o) => o.who ?? SOURCE_NAMES[o.source]);
	const parts = [...newsLines(outcomes, hideAmounts).map((l) => l.text), ...(failed.length ? [`lecture impossible : ${failed.join(', ')}`] : [])];
	return parts.length ? parts.join(' · ') : 'rien de nouveau';
}

/** A run in a few words, for a toast: its most pressing news and how many others there are; null when nothing is worth telling. */
export function shortNews(outcomes: readonly SourceOutcome[], hideAmounts: boolean): string | null {
	const content = notificationOf(outcomes, hideAmounts);
	if (!content) return null;
	return content.more ? `${content.title} · +${content.more}` : content.title;
}

/** Why each source failed, one per line (tooltip of the line in Réglages); '' when none did. */
export function failuresOf(outcomes: readonly SourceOutcome[]): string {
	return outcomes
		.filter((o) => o.state === 'failed')
		.map((o) => `${o.who ?? SOURCE_NAMES[o.source]} : ${o.error || (o.signIn ? 'à reconnecter' : 'lecture impossible')}`)
		.join('\n');
}

export interface NewsTarget {
	source: SourceId;
	/** The news is an account to sign in again: its sign-in opens rather than its page. */
	signIn: boolean;
}

export interface NotificationContent {
	title: string;
	body: string;
	/** Pieces of news besides the title. */
	more: number;
	/** Where a click goes. */
	target: NewsTarget;
}

/** Lines of the notification body; the rest is counted. */
const BODY_LINES = 3;

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * The one grouped notification of a run (or of several, merged): the most pressing news as the
 * title, the others below; no amount when `hideAmounts` (privacy mode). Null when nothing is worth
 * telling.
 */
export function notificationOf(outcomes: readonly SourceOutcome[], hideAmounts: boolean): NotificationContent | null {
	const lines = newsLines(outcomes.filter(hasNews), hideAmounts);
	const first = lines[0];
	if (!first) return null;
	const rest = lines.slice(1);
	const body = rest.slice(0, BODY_LINES).map((l) => capital(l.text));
	if (rest.length > BODY_LINES) body.push(`et ${plural(rest.length - BODY_LINES, 'autre nouveauté', 'autres nouveautés')}`);
	return { title: capital(first.text), body: body.join('\n'), more: rest.length, target: { source: first.source, signIn: !!first.signIn } };
}

const two = (n: number): string => String(n).padStart(2, '0');

/** When a run happened, as said in a sentence: « à 14:32 », « hier à 22:10 », « le 03/11 à 08:05 ». */
export function runWhen(at: number, now: number): string {
	const then = new Date(at);
	const today = new Date(now);
	const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
	const days = Math.round((midnight(today) - midnight(then)) / 86_400_000);
	const time = `à ${two(then.getHours())}:${two(then.getMinutes())}`;
	if (days <= 0) return time;
	if (days === 1) return `hier ${time}`;
	return `le ${two(then.getDate())}/${two(then.getMonth() + 1)} ${time}`;
}

/** When the last run was and what it brought, to end a sentence (Réglages, freshness tooltip): « à 14:32 — rien de nouveau ». */
export function lastRunText(last: LastRun, now: number, hideAmounts: boolean): string {
	return `${runWhen(last.at, now)} — ${summaryOf(last.outcomes, hideAmounts)}`;
}
