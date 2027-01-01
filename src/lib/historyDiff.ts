/**
 * Detailed difference between two snapshots of the data ({ budget:key → JSON text }), older then
 * newer: operations added, deleted and modified (with their fields), category changes, and the
 * other data with per-entry counts. Pure, for the history page.
 */

import { txKey } from './categories';
import { fold } from './searchQuery';
import { transactionSearchText } from './merchantSearch';
import { PREF_KEYS } from './prefs';
import { KEY_NAMES } from './restorePoints';
import type { Transaction } from './types';

export interface OpLine {
	key: string;
	date: string;
	label: string;
	/** Signed amount (debit negative). */
	amount: number;
	tx: Transaction;
}

export interface FieldChange {
	field: string;
	before: string;
	after: string;
}

export interface OpChange extends OpLine {
	fields: FieldChange[];
}

/** Manual category of an operation, before and after (null = automatic). */
export interface CategoryChange {
	key: string;
	op: OpLine | null;
	before: string | null;
	after: string | null;
}

export interface DataChange {
	key: string;
	name: string;
	added: number;
	removed: number;
	changed: number;
}

export interface HistoryDetail {
	added: OpLine[];
	/** Deleted by the user (tombstoned in the newer snapshot): they can come back. */
	removed: OpLine[];
	/** Gone without a deletion (a quick entry replaced by its bank debit, an instalment settled): never brought back. */
	replaced: number;
	changed: OpChange[];
	categories: CategoryChange[];
	data: DataChange[];
	/** Display preferences and caches that differ (readable names), shown on one quiet line. */
	quiet: string[];
}

const OPS_KEY = 'budget:imported-txs';
const DELETED_KEY = 'budget:deleted-txkeys';
const OVERRIDES_KEY = 'budget:overrides';

/** Caches and traces of use: they change on their own, never worth a restore. */
const CACHE_KEYS: ReadonlySet<string> = new Set([
	'budget:page-snapshots',
	'budget:scroll-positions',
	'budget:visit-diff',
	'budget:visit-dismissed',
	'budget:kraken-prices',
	'budget:temperatures',
	'budget:tempo',
	'budget:temperature-forecast',
	'budget:crypto-news',
	'budget:balance-range',
	'budget:maison-climate',
	'budget:maison-climate-recent',
	'budget:maison-plugs',
	'budget:maison-log'
]);

const QUIET_NAMES: Readonly<Record<string, string>> = {
	'budget:theme': 'thème',
	'budget:sidebar': 'barre latérale',
	'budget:sidebar-views': 'vues épinglées',
	'budget:sidebar-card': 'carte de la barre',
	'budget:layout': 'disposition des pages',
	'budget:modules': 'modules',
	'budget:privacy': 'mode discret',
	'budget:scroll-positions': 'positions de défilement',
	'budget:page-snapshots': 'état des pages'
};

/** Fields of an operation the user can change, with their readable name. */
const FIELDS: readonly [keyof Transaction, string][] = [
	['note', 'note'],
	['tags', 'tags'],
	['checked', 'pointage'],
	['account', 'compte'],
	['virtual_category', 'catégorie'],
	['virtual_subcategory', 'sous-catégorie'],
	['booking_date', 'date'],
	['value_date', 'date de valeur'],
	['transaction_amount', 'montant'],
	['instalment', 'échéance'],
	['quick_keep', 'saisie séparée']
];

/** Readable name of a data key. */
export function keyName(key: string): string {
	return KEY_NAMES[key] ?? QUIET_NAMES[key] ?? key.replace(/^budget:/, '');
}

/** Is this key a display preference or a cache (folded in the history)? */
export function isQuietKey(key: string): boolean {
	return PREF_KEYS.has(key) || CACHE_KEYS.has(key);
}

function parseJson(raw: string | undefined): unknown {
	if (raw === undefined) return undefined;
	try {
		return JSON.parse(raw) as unknown;
	} catch {
		return raw;
	}
}

function parseOps(raw: string | undefined): Transaction[] {
	const v = parseJson(raw);
	return Array.isArray(v) ? (v as Transaction[]).filter((t) => t && typeof t === 'object' && Array.isArray(t.remittance_information)) : [];
}

export function opLine(tx: Transaction): OpLine {
	const n = Number.parseFloat(tx.transaction_amount?.amount ?? '0') || 0;
	return {
		key: txKey(tx),
		date: tx.booking_date || tx.value_date,
		label: tx.remittance_information.join(' ').replace(/\s+/g, ' ').trim(),
		amount: tx.credit_debit_indicator === 'DBIT' ? -Math.abs(n) : Math.abs(n),
		tx
	};
}

/** A field's value in words (« — » when empty). */
function fieldText(v: unknown): string {
	if (v === undefined || v === null || v === '') return '—';
	if (typeof v === 'boolean') return v ? 'oui' : 'non';
	if (Array.isArray(v)) return v.length ? v.join(', ') : '—';
	if (typeof v === 'object') {
		const o = v as Record<string, unknown>;
		if ('amount' in o) return String(o.amount);
		if ('n' in o && 'of' in o) return `${o.n}/${o.of}`;
		return JSON.stringify(v);
	}
	return String(v);
}

function fieldChanges(before: Transaction, after: Transaction): FieldChange[] {
	const out: FieldChange[] = [];
	for (const [f, name] of FIELDS) {
		const a = fieldText(before[f]);
		const b = fieldText(after[f]);
		if (a !== b) out.push({ field: name, before: a, after: b });
	}
	if (!out.length && JSON.stringify(before) !== JSON.stringify(after)) out.push({ field: 'autre champ', before: '', after: '' });
	return out;
}

const byDate = (a: OpLine, b: OpLine) => b.date.localeCompare(a.date);

/** Entries of a JSON value, keyed (objects by key, arrays by `id` or by content). */
function entries(v: unknown): Map<string, string> | null {
	if (Array.isArray(v)) {
		const m = new Map<string, string>();
		v.forEach((item, i) => {
			const id = item && typeof item === 'object' && 'id' in item ? `id:${String((item as { id: unknown }).id)}` : `v:${JSON.stringify(item)}`;
			m.set(m.has(id) ? `${id}#${i}` : id, JSON.stringify(item));
		});
		return m;
	}
	if (v && typeof v === 'object') return new Map(Object.entries(v).map(([k, x]) => [k, JSON.stringify(x)]));
	return null;
}

/** Missing, empty list or empty object: no data. */
function isBlank(raw: string | undefined): boolean {
	return raw === undefined || raw === '' || raw === '[]' || raw === '{}' || raw === 'null';
}

function dataChange(key: string, older: string | undefined, newer: string | undefined): DataChange {
	const a = entries(parseJson(older) ?? []);
	const b = entries(parseJson(newer) ?? []);
	const out: DataChange = { key, name: keyName(key), added: 0, removed: 0, changed: 0 };
	if (!a || !b) {
		out.changed = 1;
		return out;
	}
	for (const [k, v] of b) {
		const before = a.get(k);
		if (before === undefined) out.added++;
		else if (before !== v) out.changed++;
	}
	for (const k of a.keys()) if (!b.has(k)) out.removed++;
	if (!out.added && !out.removed && !out.changed) out.changed = 1;
	return out;
}

/** What changed from `older` to `newer`. */
export function historyDetail(older: Readonly<Record<string, string>>, newer: Readonly<Record<string, string>>): HistoryDetail {
	const before = new Map(parseOps(older[OPS_KEY]).map((tx) => [txKey(tx), tx]));
	const after = new Map(parseOps(newer[OPS_KEY]).map((tx) => [txKey(tx), tx]));
	const added: OpLine[] = [];
	const changed: OpChange[] = [];
	for (const [k, tx] of after) {
		const b = before.get(k);
		if (!b) added.push(opLine(tx));
		else if (JSON.stringify(b) !== JSON.stringify(tx)) changed.push({ ...opLine(tx), fields: fieldChanges(b, tx) });
	}
	const tomb = parseJson(newer[DELETED_KEY]);
	const deleted = new Set(Array.isArray(tomb) ? tomb.filter((k): k is string => typeof k === 'string') : []);
	const gone = [...before].filter(([k]) => !after.has(k));
	const removed = gone.filter(([k]) => deleted.has(k)).map(([, tx]) => opLine(tx));
	const replaced = gone.length - removed.length;

	const ovA = (parseJson(older[OVERRIDES_KEY]) ?? {}) as Record<string, string>;
	const ovB = (parseJson(newer[OVERRIDES_KEY]) ?? {}) as Record<string, string>;
	const categories: CategoryChange[] = [];
	for (const k of new Set([...Object.keys(ovA), ...Object.keys(ovB)])) {
		const a = ovA[k] ?? null;
		const b = ovB[k] ?? null;
		if (a === b) continue;
		const tx = after.get(k) ?? before.get(k);
		categories.push({ key: k, op: tx ? opLine(tx) : null, before: a, after: b });
	}
	categories.sort((x, y) => (y.op?.date ?? '').localeCompare(x.op?.date ?? ''));

	const data: DataChange[] = [];
	const quiet: string[] = [];
	for (const k of new Set([...Object.keys(older), ...Object.keys(newer)])) {
		if (k === OPS_KEY || k === OVERRIDES_KEY || older[k] === newer[k] || (isBlank(older[k]) && isBlank(newer[k]))) continue;
		if (isQuietKey(k)) quiet.push(keyName(k));
		else data.push(dataChange(k, older[k], newer[k]));
	}
	data.sort((x, y) => x.name.localeCompare(y.name, 'fr'));
	quiet.sort((x, y) => x.localeCompare(y, 'fr'));
	return { added: added.sort(byDate), removed: removed.sort(byDate), replaced, changed: changed.sort(byDate), categories, data, quiet };
}

/** Nothing differs (quiet keys aside). */
export function isEmptyDetail(d: HistoryDetail): boolean {
	return !d.added.length && !d.removed.length && !d.replaced && !d.changed.length && !d.categories.length && !d.data.length;
}

/** The point taken right after `id` (null: `id` is the newest, its step ends now). */
export function nextPointId(points: readonly { id: number; cree_le: string }[], id: number): number | null {
	const p = points.find((x) => x.id === id);
	if (!p) return null;
	const newer = points.filter((x) => x.cree_le > p.cree_le || (x.cree_le === p.cree_le && x.id > p.id));
	newer.sort((a, b) => a.cree_le.localeCompare(b.cree_le) || a.id - b.id);
	return newer[0]?.id ?? null;
}

export interface TraceEvent {
	/** Point where the change is first seen (null: now). */
	pointId: number | null;
	/** Point just before it: its « Cette étape » shows the change (null when it is the first snapshot). */
	fromId: number | null;
	at: string;
	kind: 'appeared' | 'changed' | 'category' | 'deleted' | 'back';
	detail: string;
}

export interface Trace {
	op: OpLine;
	events: TraceEvent[];
}

export interface TraceSnapshot {
	/** Point id, null for the data now. */
	id: number | null;
	at: string;
	data: Readonly<Record<string, string>>;
}

/**
 * Life of the operations whose text holds `query` (accents ignored) across snapshots taken oldest
 * first: when each appeared, changed (fields), changed category, was deleted or came back. The
 * operations with the most events first, `limit` at most; the ones that never changed are only
 * counted. `categoryLabel` names a category id.
 */
export function traceOperations(
	snapshots: readonly TraceSnapshot[],
	query: string,
	categoryLabel: (id: string) => string = (id) => id,
	limit = 12
): { traces: Trace[]; unchanged: number } {
	const q = fold(query.trim());
	if (!q) return { traces: [], unchanged: 0 };
	const traces = new Map<string, Trace>();
	let prev: { ops: Map<string, Transaction>; overrides: Record<string, string>; deleted: Set<string> } | null = null;
	let prevId: number | null = null;
	for (const snap of snapshots) {
		const ops = new Map(parseOps(snap.data[OPS_KEY]).filter((tx) => transactionSearchText(tx).includes(q)).map((tx) => [txKey(tx), tx]));
		const overrides = (parseJson(snap.data[OVERRIDES_KEY]) ?? {}) as Record<string, string>;
		const tomb = parseJson(snap.data[DELETED_KEY]);
		const deleted = new Set(Array.isArray(tomb) ? tomb.filter((k): k is string => typeof k === 'string') : []);
		const event = (key: string, tx: Transaction, kind: TraceEvent['kind'], detail: string) => {
			const t = traces.get(key) ?? { op: opLine(tx), events: [] };
			t.events.push({ pointId: snap.id, fromId: prevId, at: snap.at, kind, detail });
			traces.set(key, t);
		};
		for (const [key, tx] of ops) {
			const before = prev?.ops.get(key);
			if (!prev) traces.set(key, { op: opLine(tx), events: [] });
			else if (!before) event(key, tx, prev.deleted.has(key) ? 'back' : 'appeared', prev.deleted.has(key) ? 'rétablie' : 'ajoutée');
			else {
				const fields = fieldChanges(before, tx).filter((f) => f.before || f.after);
				if (fields.length) event(key, tx, 'changed', fields.map((f) => `${f.field} : ${f.before} → ${f.after}`).join(' · '));
			}
			const a = prev ? (prev.overrides[key] ?? null) : null;
			const b = overrides[key] ?? null;
			if (prev && a !== b) event(key, tx, 'category', `${a ? categoryLabel(a) : 'automatique'} → ${b ? categoryLabel(b) : 'automatique'}`);
		}
		if (prev) {
			for (const [key, tx] of prev.ops) if (!ops.has(key)) event(key, tx, 'deleted', deleted.has(key) ? 'supprimée' : 'remplacée par l’app');
		}
		prev = { ops, overrides, deleted };
		prevId = snap.id;
	}
	const all = [...traces.values()];
	const moved = all.filter((t) => t.events.length > 0).sort((x, y) => y.events.length - x.events.length || y.op.date.localeCompare(x.op.date));
	return { traces: moved.slice(0, limit), unchanged: all.length - moved.length };
}
