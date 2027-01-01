/** Colour helpers (two-tone category gradients, a brand colour on white). */

/** "#c9a86c" → [201, 168, 108]; null when invalid. */
function hexToRgb(hex: string): [number, number, number] | null {
	const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
	if (!m) return null;
	const n = parseInt(m[1], 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Lightens a hex colour by mixing it towards white.
 * amount = 0.25 → ~25 % lighter tone (for two-tone gradients).
 */
export function lighten(hex: string, amount = 0.25): string {
	const rgb = hexToRgb(hex);
	if (!rgb) return hex;
	const mix = rgb.map((c) => Math.round(c + (255 - c) * Math.min(Math.max(amount, 0), 1)));
	return `#${mix.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

/** Does `hex` show on white (contrast ≥ 1.4:1, enough for a logo's shape)? False for an invalid colour. */
export function readsOnWhite(hex: string): boolean {
	const rgb = hexToRgb(hex);
	if (!rgb) return false;
	const [r, g, b] = rgb.map((c) => {
		const v = c / 255;
		return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
	}) as [number, number, number];
	return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) >= 1.4;
}


/** "#c77f3e" → [h 0-360, s 0-1, l 0-1]; null when invalid. */
export function hexToHsl(hex: string): [number, number, number] | null {
	const rgb = hexToRgb(hex);
	if (!rgb) return null;
	const [r, g, b] = rgb.map((c) => c / 255) as [number, number, number];
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const l = (max + min) / 2;
	if (max === min) return [0, 0, l];
	const d = max - min;
	const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
	let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
	h *= 60;
	return [h, s, l];
}

/** [h, s, l] → "#rrggbb". */
export function hslToHex(h: number, s: number, l: number): string {
	const k = (n: number) => (n + h / 30) % 12;
	const a = s * Math.min(l, 1 - l);
	const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
	return `#${[f(0), f(8), f(4)].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Category colour toned for a theme: same hue, so a category stays recognisable from one theme
 * to the next, lower chroma on a light theme (the palette sits on paper, not on a poster), lifted
 * lightness and slightly lower chroma on a dark theme (the same ink reads dull on ink).
 */
export function categoryTone(hex: string, mode: 'light' | 'dark'): string {
	const hsl = hexToHsl(hex);
	if (!hsl) return hex;
	const [h, s, l] = hsl;
	if (mode === 'light') return hslToHex(h, s * 0.74, Math.min(l, 0.5));
	return hslToHex(h, s * 0.82, l + (1 - l) * 0.2);
}
