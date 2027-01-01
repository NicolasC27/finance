import { scaleBox, type Box } from './zoomModel';

/**
 * Screen → CSS pixel conversions under the app-wide zoom (CSS `zoom` on <html>, see
 * zoom.svelte.ts). Pointer coordinates, getBoundingClientRect, elementFromPoint,
 * window.innerWidth/innerHeight and the window scroll (scrollX/scrollY, scrollBy, scrollTo) are in
 * screen pixels, so a scroll computed from rects or pointer moves needs no conversion; CSS lengths
 * (left, top, width, offsetWidth, SVG user units of a sized box) are in zoomed pixels. A scroll
 * position kept across a zoom change is stored in CSS pixels (toCss) and replayed with toScreen.
 */

export function zoomFactor(): number {
	if (typeof document === 'undefined') return 1;
	const z = parseFloat(document.documentElement.style.zoom);
	return Number.isFinite(z) && z > 0 ? z : 1;
}

/** Screen pixels → zoomed CSS pixels. */
export const toCss = (v: number): number => v / zoomFactor();

/** Zoomed CSS pixels → screen pixels. */
export const toScreen = (v: number): number => v * zoomFactor();

export const cssBox = (b: Box): Box => scaleBox(b, zoomFactor());

/** The window size in zoomed CSS pixels. */
export const cssViewport = (): { width: number; height: number } => ({ width: window.innerWidth / zoomFactor(), height: window.innerHeight / zoomFactor() });
