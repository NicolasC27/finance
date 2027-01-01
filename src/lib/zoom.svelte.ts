/**
 * App-wide zoom (Réglages › Zoom): CSS `zoom` on <html> scales text, icons, charts and spacing.
 * Kept per screen in this browser (not in the database), applied before the app mounts.
 * Pointer code converts screen pixels with zoom.ts. In a private window the zoom lasts for the visit.
 */

import { DEFAULT_ZOOM, clampZoom, rescaleScroll } from './zoomModel';

export { DEFAULT_ZOOM, ZOOMS, clampZoom, stepZoom, scaleBox, type Box } from './zoomModel';

const KEY = 'ui-zoom';

function readStored(): number {
	try {
		const raw = localStorage.getItem(KEY);
		return raw ? clampZoom(Number(raw)) : DEFAULT_ZOOM;
	} catch {
		return DEFAULT_ZOOM;
	}
}

export const zoomState = $state({ pct: typeof window === 'undefined' ? DEFAULT_ZOOM : readStored() });

export function applyZoom(): void {
	if (typeof document === 'undefined') return;
	const root = document.documentElement;
	if (zoomState.pct === DEFAULT_ZOOM) root.style.removeProperty('zoom');
	else root.style.zoom = String(zoomState.pct / 100);
}

/** Sets the zoom, keeping what sits in the middle of the window where it was. */
export function setZoom(pct: number): void {
	const from = zoomState.pct;
	const y = window.scrollY;
	zoomState.pct = clampZoom(pct);
	applyZoom();
	if (y > 0 && from !== zoomState.pct) window.scrollTo(window.scrollX, rescaleScroll(y, from, zoomState.pct, window.innerHeight / 2));
	try {
		if (zoomState.pct === DEFAULT_ZOOM) localStorage.removeItem(KEY);
		else localStorage.setItem(KEY, String(zoomState.pct));
	} catch {
		return;
	}
}
