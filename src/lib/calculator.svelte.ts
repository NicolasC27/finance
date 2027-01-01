/**
 * State of the floating calculator (#438): open or not, the line being typed, the tape of past
 * lines, where the panel sits and the amount field it writes back into. The tape, the place and the
 * keypad choice are a preference of this browser (`budget:calculator`).
 */

import { evaluate, forField, formatResult, hasOperation, numberAt, spaced, withPicked } from './calculator';
import { calcScope } from './calculatorNames.svelte';
import { persistJson } from './storage';

const KEY = 'budget:calculator';
const TAPE_MAX = 30;

export interface TapeLine {
	text: string;
	value: number;
}

interface Stored {
	tape: TapeLine[];
	pos: { x: number; y: number } | null;
	keys: boolean;
}

function load(): Stored {
	const empty: Stored = { tape: [], pos: null, keys: true };
	if (typeof localStorage === 'undefined') return empty;
	try {
		const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Stored> | null;
		if (!raw || typeof raw !== 'object') return empty;
		const tape = Array.isArray(raw.tape) ? raw.tape.filter((l): l is TapeLine => typeof l?.text === 'string' && Number.isFinite(l?.value)).slice(-TAPE_MAX) : [];
		const pos = raw.pos && Number.isFinite(raw.pos.x) && Number.isFinite(raw.pos.y) ? { x: raw.pos.x, y: raw.pos.y } : null;
		return { tape, pos, keys: raw.keys !== false };
	} catch {
		return empty;
	}
}

const stored = load();

export const calc = $state({
	open: false,
	/** The line being typed. */
	text: '',
	tape: stored.tape,
	/** Top-left corner in CSS pixels once the panel was dragged; null for its corner by default. */
	pos: stored.pos,
	/** Keypad shown under the line. */
	keys: stored.keys,
	/** Next click on the page sends the amount under the pointer to the line. */
	picking: false,
	/** Bumped to ask the panel to focus its line. */
	focus: 0
});

/** Amount field the result goes back into (the one `=` was typed in); kept out of the reactive state. */
let field: HTMLInputElement | null = null;
/** What had the focus when the panel opened, given back when it closes. */
let focusedBefore: HTMLElement | null = null;
let fieldLabel = $state('');

export function calcField(): { el: HTMLInputElement; label: string } | null {
	const label = fieldLabel;
	return field && label && field.isConnected ? { el: field, label } : null;
}

function save(): void {
	persistJson(KEY, { tape: calc.tape, pos: calc.pos, keys: calc.keys } satisfies Stored);
}

/** The amount field an event comes from (`type=number` or a decimal keyboard), never a one-time code. */
export function amountFieldOf(target: EventTarget | null): HTMLInputElement | null {
	if (!(target instanceof HTMLInputElement) || target.disabled || target.readOnly) return null;
	if (target.closest('[data-calculator]') || target.autocomplete === 'one-time-code') return null;
	return target.type === 'number' || target.inputMode === 'decimal' ? target : null;
}

function labelOf(el: HTMLInputElement): string {
	const named = el.getAttribute('aria-label') ?? el.labels?.[0]?.textContent ?? el.placeholder ?? '';
	return named.replace(/\s+/g, ' ').trim() || 'champ';
}

/** Opens the panel; from an amount field, starts from its value and remembers where to write back. */
export function openCalculator(from: HTMLInputElement | null = null): void {
	if (from) {
		field = from;
		fieldLabel = labelOf(from);
		const current = evaluate(from.value);
		calc.text = 'value' in current && current.value !== 0 ? formatResult(current.value) : '';
	}
	const active = typeof document === 'undefined' ? null : document.activeElement;
	if (!calc.open) focusedBefore = active instanceof HTMLElement && active !== document.body && !active.closest('[data-calculator]') ? active : null;
	calc.open = true;
	calc.focus++;
}

export function closeCalculator(): void {
	const back = field ?? focusedBefore;
	calc.open = false;
	calc.picking = false;
	focusedBefore = null;
	detachField();
	if (back?.isConnected) back.focus();
}

export function toggleCalculator(): void {
	if (calc.open) closeCalculator();
	else openCalculator();
}

export function detachField(): void {
	field = null;
	fieldLabel = '';
}

/** Keeps the line on the tape and leaves its result on the line; null when the line has no value. */
export function commitLine(): number | null {
	const scope = calcScope();
	const result = evaluate(calc.text, false, scope);
	if (!('value' in result)) return null;
	const text = spaced(calc.text);
	const last = calc.tape[calc.tape.length - 1];
	if (hasOperation(calc.text, scope) && !(last?.text === text && last.value === result.value)) {
		calc.tape = [...calc.tape, { text, value: result.value }].slice(-TAPE_MAX);
		save();
	}
	calc.text = formatResult(result.value);
	return result.value;
}

/** Writes the value of the line into the amount field and closes; false when there is nothing to write. */
export function writeToField(): boolean {
	const target = calcField();
	if (!target) return false;
	const value = commitLine();
	if (value === null) return false;
	target.el.value = forField(value, target.el.type === 'number');
	target.el.dispatchEvent(new Event('input', { bubbles: true }));
	target.el.dispatchEvent(new Event('change', { bubbles: true }));
	calc.text = '';
	closeCalculator();
	return true;
}

export function clearTape(): void {
	calc.tape = [];
	save();
}

export function setCalcPosition(pos: { x: number; y: number } | null): void {
	calc.pos = pos;
	save();
}

export function toggleKeys(): void {
	calc.keys = !calc.keys;
	save();
}

function visibleText(el: Element): string {
	let text = '';
	const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		if (!node.parentElement?.closest('[aria-hidden="true"]') || el.closest('[aria-hidden="true"]')) text += node.nodeValue ?? '';
	}
	return text;
}

function caretAt(x: number, y: number): { node: Node; offset: number } | null {
	const doc = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
	const position = doc.caretPositionFromPoint?.(x, y);
	if (position) return { node: position.offsetNode, offset: position.offset };
	const range = document.caretRangeFromPoint?.(x, y);
	return range ? { node: range.startContainer, offset: range.startOffset } : null;
}

/**
 * The amount written under a point of the page: the widest piece of text around the click that
 * holds one number only (an amount split over several spans reads whole); in a sentence with several
 * numbers, the one under the pointer.
 */
export function amountUnder(target: Element, x: number, y: number): number | null {
	let best: number | null = null;
	let el: Element | null = target;
	for (let depth = 0; el && el !== document.body && depth < 6; depth++, el = el.parentElement) {
		const text = visibleText(el);
		if (text.length > 80) break;
		const found = numberAt(text);
		if (found !== null) best = found;
		else if (numberAt(text, 0) !== null) break;
	}
	if (best !== null) return best;
	const caret = caretAt(x, y);
	if (caret?.node.nodeType === Node.TEXT_NODE && target.contains(caret.node)) return numberAt(caret.node.nodeValue ?? '', caret.offset);
	return null;
}

/** Sends an amount picked on the page to the line (a fresh line when the panel was closed); false when there is none under the pointer. */
export function pickAmount(target: Element, x: number, y: number): boolean {
	const value = amountUnder(target, x, y);
	if (value === null) return false;
	calc.text = withPicked(calc.open ? calc.text : '', value);
	calc.open = true;
	calc.focus++;
	return true;
}
