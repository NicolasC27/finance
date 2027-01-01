/** Pure part of the app-wide zoom (see zoom.svelte.ts): steps and screen → CSS pixel boxes. */

export const ZOOMS = [80, 90, 100, 110, 120, 130, 140, 150] as const;
export const DEFAULT_ZOOM = 100;

export interface Box {
	left: number;
	top: number;
	right: number;
	bottom: number;
	width: number;
	height: number;
}

export function clampZoom(pct: number): number {
	if (!Number.isFinite(pct)) return DEFAULT_ZOOM;
	return Math.min(ZOOMS[ZOOMS.length - 1]!, Math.max(ZOOMS[0]!, Math.round(pct / 10) * 10));
}

/** The next zoom step up (+1) or down (-1), clamped. */
export function stepZoom(pct: number, dir: 1 | -1): number {
	return clampZoom(clampZoom(pct) + dir * 10);
}

/** A screen-pixel box in zoomed CSS pixels. */
export function scaleBox(b: Box, z: number): Box {
	return { left: b.left / z, top: b.top / z, right: b.right / z, bottom: b.bottom / z, width: b.width / z, height: b.height / z };
}

/**
 * Window scroll offset (screen pixels) after the zoom goes from `from` to `to`, keeping in place the
 * content `anchor` pixels below the window top (the middle of the window keeps what was being read).
 */
export function rescaleScroll(y: number, from: number, to: number, anchor = 0): number {
	return from > 0 ? Math.max(0, ((y + anchor) * to) / from - anchor) : y;
}
