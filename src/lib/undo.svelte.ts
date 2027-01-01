/**
 * Global undo / redo (Ctrl+Z, Ctrl+Shift+Z): every write of an undoable data key that follows a
 * click or a key press is recorded with the value it replaced; writes within 400 ms form one
 * step. Undo writes the old values back and asks the owning module to read them again, so every
 * page shows the change at once, without a reload. Writes the app makes on its own (start-up,
 * imports running in the background, what modules redo after an undo) are not recorded. A step
 * that also wrote data no module can read again is refused rather than half undone. 20 steps,
 * this session only.
 */

import { KEY_NAMES } from './restorePoints';
import { PREF_KEYS } from './prefs';

const MAX_STEPS = 20;
const GROUP_MS = 400;
const AFTER_INPUT_MS = 1500;

type Values = Map<string, string | null>;

const reloaders = new Map<string, (() => void)[]>();
let undoStack: Values[] = [];
let redoStack: Values[] = [];
let open: Values | null = null;
let closeTimer: ReturnType<typeof setTimeout> | undefined;
let replaying = false;
let lastInput = -Infinity;
let installed = false;

export const undoState = $state({ canUndo: false, canRedo: false });

function refresh(): void {
	undoState.canUndo = undoStack.length > 0;
	undoState.canRedo = redoStack.length > 0;
}

/** A data key whose module can read it again after an undo (registered next to its state; several modules may follow one key). */
export function undoable(key: string, reload: () => void): void {
	reloaders.set(key, [...(reloaders.get(key) ?? []), reload]);
}

/** Caches, memories and screen state written next to the data: an undo leaves them as they are. */
const SIDE_KEYS: ReadonlySet<string> = new Set([
	'budget:quick-memory',
	'budget:page-snapshots',
	'budget:scroll-positions',
	'budget:visit-diff',
	'budget:visit-dismissed',
	'budget:balance-range',
	'budget:kraken-prices',
	'budget:temperatures',
	'budget:tempo',
	'budget:temperature-forecast',
	'budget:miele',
	'budget:maison-climate',
	'budget:maison-climate-recent',
	'budget:maison-plugs',
	'budget:maison-log',
	'budget:crypto-news',
	'budget:crypto-snapshots',
	'budget:ia-chat',
	'budget:ia-reports',
	'budget:ia-config'
]);

/** Data of the app (not a preference nor a cache): what a step keeps, followed by a module or not. */
const isData = (key: string) => key.startsWith('budget:') && !PREF_KEYS.has(key) && !SIDE_KEYS.has(key);

function record(key: string, before: string | null): void {
	if (replaying || !isData(key) || performance.now() - lastInput > AFTER_INPUT_MS) return;
	if (!open) {
		open = new Map();
		undoStack.push(open);
		if (undoStack.length > MAX_STEPS) undoStack = undoStack.slice(-MAX_STEPS);
		redoStack = [];
	}
	if (!open.has(key)) open.set(key, before);
	clearTimeout(closeTimer);
	closeTimer = setTimeout(() => (open = null), GROUP_MS);
	refresh();
}

/**
 * Starts recording (once). Only over the database storage: in the browser fallback `localStorage`
 * is the real Storage, whose methods cannot be wrapped.
 */
export function installUndo(): void {
	if (installed || typeof window === 'undefined') return;
	const ls = window.localStorage;
	if (typeof Storage !== 'undefined' && ls instanceof Storage) return;
	installed = true;
	const set = ls.setItem.bind(ls);
	const remove = ls.removeItem.bind(ls);
	ls.setItem = (key: string, value: string) => {
		record(key, ls.getItem(key));
		set(key, value);
	};
	ls.removeItem = (key: string) => {
		record(key, ls.getItem(key));
		remove(key);
	};
	const mark = () => (lastInput = performance.now());
	window.addEventListener('pointerdown', mark, { capture: true });
	window.addEventListener('keydown', mark, { capture: true });
}

/** Writes values back and lets their modules read them; returns the values they replaced. */
function apply(values: Values): Values {
	const replaced: Values = new Map();
	replaying = true;
	try {
		for (const [key, value] of values) {
			replaced.set(key, localStorage.getItem(key));
			if (value === null) localStorage.removeItem(key);
			else localStorage.setItem(key, value);
		}
	} finally {
		replaying = false;
	}
	for (const key of values.keys()) for (const reload of reloaders.get(key) ?? []) reload();
	lastInput = -Infinity;
	return replaced;
}

/** Does a step change anything compared with the data now? */
function changes(values: Values): boolean {
	for (const [key, value] of values) if (localStorage.getItem(key) !== value) return true;
	return false;
}

const NAMES: Readonly<Record<string, string>> = {
	'budget:imported-txs': 'opérations',
	'budget:deleted-txkeys': 'suppression',
	'budget:overrides': 'catégorie',
	'budget:sub-overrides': 'sous-catégorie',
	'budget:cat-rules': 'règle',
	'budget:internal-transfers': 'masquage du budget',
	'budget:vacation-assign': 'vacances',
	'budget:trier-kept': 'tri',
	'budget:tax-aside': 'mise de côté pour l’impôt',
	'budget:month-done': 'À faire ce mois',
	'budget:budgets': 'budgets',
	'budget:envelope-modes': 'report des enveloppes'
};

/** What a step touched, in words (« catégorie, règle »). */
function describe(values: Values): string {
	const keys = [...values.keys()].filter((k) => !(k === 'budget:imported-txs' && values.has('budget:deleted-txkeys')));
	return [...new Set(keys.map((k) => NAMES[k] ?? KEY_NAMES[k] ?? k.replace(/^budget:/, '')))].join(', ');
}

/** What an undo or a redo did: the step in words, a step it refused, or nothing to do (null). */
export type UndoResult = { done: string } | { refused: string } | null;

function move(from: Values[], to: Values[]): UndoResult {
	clearTimeout(closeTimer);
	open = null;
	while (from.length > 0) {
		const step = from.pop()!;
		const followed = [...step.keys()].filter((k) => reloaders.has(k));
		if (!followed.length || !changes(step)) continue;
		const loose = [...step.keys()].filter((k) => !reloaders.has(k));
		if (loose.length) {
			refresh();
			return { refused: loose.map((k) => KEY_NAMES[k] ?? k.replace(/^budget:/, '')).join(', ') };
		}
		to.push(apply(step));
		refresh();
		return { done: describe(step) };
	}
	refresh();
	return null;
}

/** Undoes the last recorded step. */
export function undo(): UndoResult {
	return move(undoStack, redoStack);
}

/** Redoes the last undone step. */
export function redo(): UndoResult {
	return move(redoStack, undoStack);
}
