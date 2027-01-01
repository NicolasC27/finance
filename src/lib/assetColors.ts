/**
 * One colour per crypto asset (#466), defined here and nowhere else: the mark of the positions
 * table, the composition strip, the sale tracks and the curve all read it, so an asset keeps its
 * colour across the page. Hues only, not logos; none is the green of a gain, the vermilion of an
 * alert or the blue of the accent. `assetInk` mixes the hue with the theme's ink, which keeps a
 * line or a bar at 3.9:1 or more on the surface of the eight themes.
 */

const PALETTE = ['#c0842e', '#7b62c9', '#0f9b8e', '#c2507a', '#1f8fc0', '#8c9a2e', '#9e5598', '#6f8fa6'] as const;

/** The assets met most often keep a hue of their own; the others take one from their name. */
const FIXED: Readonly<Record<string, number>> = { BTC: 0, ETH: 1, SOL: 2, DOT: 3, ADA: 4, ATOM: 5, LINK: 6, XRP: 7 };

/** Base hue of an asset ('#c0842e'): the same symbol always gives the same colour. */
export function assetColor(symbol: string): string {
	const key = symbol.trim().toUpperCase();
	const fixed = FIXED[key];
	if (fixed !== undefined) return PALETTE[fixed]!;
	let sum = 0;
	for (const ch of key) sum = (sum * 31 + ch.charCodeAt(0)) % 9973;
	return PALETTE[sum % PALETTE.length]!;
}

/** CSS colour of a line, a bar or a dot of that asset, readable on every theme. */
export function assetInk(symbol: string): string {
	return `color-mix(in oklab, ${assetColor(symbol)} 80%, var(--text))`;
}
