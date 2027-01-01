import type { CategoryId, Transaction } from './types';
import type { ScheduleItem } from './schedule';

/**
 * Pure part of the island actions of the « Carte » plane (#232): the drag of an operation onto an
 * envelope (what a drop changes, the long press that starts a drag with a finger, the hit test of
 * the drop targets), the compact envelope knob, and the quick entry that marks a deadline as paid.
 * The reactive side (drag in progress, registered targets, the store calls) is in
 * islandActions.svelte.ts.
 */

/** Type of the data an operation row puts in the browser's drag. */
export const DRAG_MIME = 'application/x-budget-operation';
/** Hold time of a finger before a row lifts (ms) and how far it may drift meanwhile (px). */
export const LONG_PRESS_MS = 350;
export const PRESS_SLOP = 8;

export interface DragPayload {
	/** txKey of the operation. */
	key: string;
	/** Category it leaves. */
	categoryId: CategoryId;
	label: string;
}

export function encodeDrag(payload: DragPayload): string {
	return JSON.stringify(payload);
}

/** The payload of a drag, null when the data is not one of ours. */
export function decodeDrag(raw: string | null | undefined): DragPayload | null {
	if (!raw) return null;
	try {
		const p = JSON.parse(raw) as Partial<DragPayload>;
		return typeof p.key === 'string' && typeof p.categoryId === 'string' ? { key: p.key, categoryId: p.categoryId, label: String(p.label ?? '') } : null;
	} catch {
		return null;
	}
}

/** The category a drop moves the operation to, null when it is already there. */
export function resolveDrop(from: CategoryId, to: CategoryId): CategoryId | null {
	return from === to ? null : to;
}

export type PressPhase = 'idle' | 'pressing' | 'dragging';

/** A finger on a row: pressing until the hold time, then dragging; a slide before the hold time is a scroll. */
export interface PressState {
	phase: PressPhase;
	x: number;
	y: number;
	/** When the press started (ms). */
	at: number;
}

export const IDLE_PRESS: PressState = { phase: 'idle', x: 0, y: 0, at: 0 };

export function pressDown(x: number, y: number, at: number): PressState {
	return { phase: 'pressing', x, y, at };
}

/** A move: past the slop before the hold time the finger is scrolling, after it the row is dragged. */
export function pressMove(state: PressState, x: number, y: number, at: number, delay = LONG_PRESS_MS, slop = PRESS_SLOP): PressState {
	if (state.phase === 'idle') return state;
	if (state.phase === 'dragging') return { ...state, x, y };
	const held = at - state.at >= delay;
	if (held) return { phase: 'dragging', x, y, at: state.at };
	return Math.hypot(x - state.x, y - state.y) > slop ? IDLE_PRESS : state;
}

/** Time passing without a move: the press becomes a drag once the hold time is reached. */
export function pressTick(state: PressState, at: number, delay = LONG_PRESS_MS): PressState {
	return state.phase === 'pressing' && at - state.at >= delay ? { ...state, phase: 'dragging' } : state;
}

export function pressUp(): PressState {
	return IDLE_PRESS;
}

export interface Rect {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

/** The target under a point, the last registered first when two overlap; null outside all of them. */
export function targetAt<T>(targets: readonly { id: T; rect: Rect }[], x: number, y: number): T | null {
	for (let i = targets.length - 1; i >= 0; i--) {
		const t = targets[i]!;
		if (x >= t.rect.left && x <= t.rect.right && y >= t.rect.top && y <= t.rect.bottom) return t.id;
	}
	return null;
}

/** Envelope knob: step of a move (€), smallest budget it keeps (an envelope at 0 € disappears), track bounds. */
export const KNOB_STEP = 10;
export const KNOB_MIN = 10;
export const KNOB_FLOOR_MAX = 250;
export const KNOB_CAP_MAX = 5000;

/** Track maximum: about 1.3 × the larger of budget and spending, rounded up to 50 €, within [250, 5000]. */
export function knobMax(budget: number, used: number): number {
	return Math.min(Math.max(Math.ceil((Math.max(budget, used) * 1.3) / 50) * 50, KNOB_FLOOR_MAX), KNOB_CAP_MAX);
}

/** Budget at a point of the track (0 = left, 1 = right), on the step and never below the minimum. */
export function knobValue(t: number, max: number, step = KNOB_STEP, min = KNOB_MIN): number {
	const clamped = Math.min(Math.max(t, 0), 1);
	return Math.min(Math.max(Math.round((clamped * max) / step) * step, min), max);
}

/** Deadlines the plane can mark as paid: a detected direct debit, not seen on the statements yet, with an expected amount. */
export function canPay(item: ScheduleItem): boolean {
	return !!item.series?.startsWith('debit:') && !item.done && item.amount !== undefined && item.amount > 0;
}

/**
 * The quick entry that marks a deadline as paid today: the words of its latest operation (so the
 * schedule recognises the series and the statement pairs it), the expected amount, its account.
 */
export function paidEntry(item: ScheduleItem, latest: Transaction | undefined, today: string, account: string): Transaction | null {
	if (item.amount === undefined || item.amount <= 0) return null;
	return {
		transaction_amount: { amount: item.amount.toFixed(2), currency: 'EUR' },
		booking_date: today,
		value_date: today,
		remittance_information: latest ? [...latest.remittance_information] : [item.label],
		credit_debit_indicator: 'DBIT',
		account: latest?.account ?? account,
		source: 'manual'
	};
}
