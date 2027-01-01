/**
 * Design handling: the editorial look (serif titles, cards, left sidebar, the colour themes), the
 * « Instrument » look (top bar, hairline panels, one sans-serif, its own Carbone / Craie palettes)
 * the « Magazine » look (paper, large serif, a table of contents, written captions) or « Carte »
 * (the home page is one zoomable canvas of islands, the other pages keep the editorial look and its
 * themes), persisted through `data-design` on <html>. Instrument and Magazine ignore the colour
 * themes: their own palette drives the `light` class instead.
 */

export type Design = 'editorial' | 'instrument' | 'instrument-craie' | 'magazine' | 'map';

export interface DesignMeta {
	id: Design;
	label: string;
	/** Light variant: the `light` class goes on <html>. */
	light: boolean;
	/** Page background, for the mobile browser bar. */
	bg: string;
}

export const DESIGNS: readonly DesignMeta[] = [
	{ id: 'editorial', label: 'Éditorial', light: true, bg: '#edeff3' },
	{ id: 'instrument', label: 'Instrument · Carbone', light: false, bg: '#121417' },
	{ id: 'instrument-craie', label: 'Instrument · Craie', light: true, bg: '#f4f4f2' },
	{ id: 'magazine', label: 'Magazine', light: true, bg: '#fbf8f3' },
	{ id: 'map', label: 'Carte', light: true, bg: '#eef0ee' }
];

export const DESIGN_KEY = 'budget:design';

/** Design shown without a stored preference: the editorial look. */
export const DEFAULT_DESIGN: Design = 'editorial';

const DESIGN_IDS = new Set<string>(DESIGNS.map((d) => d.id));

/** A stored value → a design, null when unknown. */
export function parseDesign(raw: string | null | undefined): Design | null {
	return raw && DESIGN_IDS.has(raw) ? (raw as Design) : null;
}

/** Instrument, in either palette: the top bar and the hairline panels. */
export function isInstrument(design: Design): boolean {
	return design.startsWith('instrument');
}

/** Magazine: the table of contents and the written captions. */
export function isMagazine(design: Design): boolean {
	return design === 'magazine';
}

/** Any design with a palette of its own: the colour themes only apply to the editorial look. */
export function hasOwnPalette(design: Design): boolean {
	return isInstrument(design) || isMagazine(design);
}

/** Carte: the home route is the canvas; the colour theme stays in charge of the palette. */
export function isMap(design: Design): boolean {
	return design === 'map';
}

export function designMeta(design: Design): DesignMeta {
	return DESIGNS.find((d) => d.id === design) ?? DESIGNS[0]!;
}

const canStore = typeof localStorage !== 'undefined';

/** Initial design: stored preference if any, otherwise the default. */
export function initDesign(): Design {
	if (!canStore) return DEFAULT_DESIGN;
	try {
		return parseDesign(localStorage.getItem(DESIGN_KEY)) ?? DEFAULT_DESIGN;
	} catch {
		return DEFAULT_DESIGN;
	}
}

/**
 * Applies the design: `data-design` on <html> (absent for the editorial look, whose themes set the
 * `light` class themselves), the `light` class and the browser bar colour for the designs with a
 * palette of their own; Carte only marks <html> and leaves the theme's palette in place. Call it
 * after applyTheme: they override what the theme decided. Persists on an explicit choice.
 */
export function applyDesign(design: Design, persist = true): void {
	if (typeof document === 'undefined') return;
	const meta = designMeta(design);
	const html = document.documentElement;
	if (hasOwnPalette(design)) {
		html.dataset.design = design;
		html.classList.toggle('light', meta.light);
		document.querySelector('meta[name="theme-color"]')?.setAttribute('content', meta.bg);
	} else if (isMap(design)) {
		html.dataset.design = design;
	} else {
		delete html.dataset.design;
	}
	if (persist && canStore) {
		try {
			localStorage.setItem(DESIGN_KEY, design);
		} catch {
		}
	}
}
