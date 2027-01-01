import type { Transaction } from './types';
import { categorize, txKey } from './categories';
import { budgetState } from './budget.svelte';
import { getMerchantCategoryMap, getTransactions, previewImport, type ImportPreview } from './store.svelte';
import { persistJson } from './storage';
import { ALERT_FLAGS, reviewLines, type ReviewLine } from './importReview';

/**
 * Imports waiting for the review dialog, in arrival order. Each one is previewed only when it
 * reaches the head of the queue, against the operations accepted from the files before it. An
 * import bringing nothing new is applied at once (the feedback box gives its counts), and so is one
 * without a possible duplicate or unusual amount when the user chose « seulement s'il y a une alerte ».
 */

export interface PendingImport {
	id: number;
	txs: Transaction[];
	fileName: string;
	knownElsewhere: number;
	/** What the file also held and why it is left out. */
	note?: string;
	/** Saves the import, leaving out the refused keys. */
	apply: (refuse: ReadonlySet<string>) => void;
	/** Read once the import reaches the head of the queue, for the dialog. */
	review?: { preview: ImportPreview; lines: ReviewLine[] };
}

/** When the dialog opens: for every import bringing something new, or only when a new line raises an alert. */
export type ReviewMode = 'always' | 'alerts';

const MODE_KEY = 'budget:import-review';

function loadMode(): ReviewMode {
	try {
		const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(MODE_KEY);
		return raw && (JSON.parse(raw) as { mode?: unknown }).mode === 'alerts' ? 'alerts' : 'always';
	} catch {
		return 'always';
	}
}

export const importReviewState = $state({ mode: loadMode() });

/** Imports waiting, head first (not deeply reactive: the operations are read, never changed here). */
let queue = $state.raw<PendingImport[]>([]);

let nextId = 1;

export function setReviewMode(mode: ReviewMode): void {
	importReviewState.mode = mode;
	persistJson(MODE_KEY, { mode });
}

/** Reads the import at the head of the queue (preview and review lines, kept for the dialog); false when it can be applied at once. */
function needsReview(p: PendingImport): boolean {
	const preview = previewImport(p.txs, p.knownElsewhere);
	if (!preview.fresh.length) return false;
	const map = getMerchantCategoryMap();
	const lines = reviewLines(preview.fresh, getTransactions(), txKey, (tx) => categorize(tx, budgetState.overrides, undefined, map) === 'autre');
	p.review = { preview, lines };
	return importReviewState.mode === 'always' || lines.some((l) => l.flags.some((f) => ALERT_FLAGS.has(f)));
}

function drain(): void {
	while (queue.length) {
		const head = queue[0]!;
		if (needsReview(head)) {
			queue = [head, ...queue.slice(1)];
			return;
		}
		queue = queue.slice(1);
		head.apply(new Set());
	}
}

/** Queues an import for review (applied at once when nothing calls for a look and nothing waits before it). */
export function requestImport(p: Omit<PendingImport, 'id'>): void {
	queue = [...queue, { ...p, id: nextId++ }];
	drain();
}

/** Imports waiting behind the one under review. */
export function waitingImports(): number {
	return Math.max(0, queue.length - 1);
}

/** Import under review, null when none. */
export function currentImport(): PendingImport | null {
	return queue[0] ?? null;
}

/** Decision on the import under review: saved without the refused keys, or dropped (`refuse` null). */
export function decideImport(refuse: ReadonlySet<string> | null): void {
	const head = queue[0];
	if (!head) return;
	queue = queue.slice(1);
	if (refuse) head.apply(refuse);
	drain();
}
