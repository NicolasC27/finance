import { persistJson } from './storage';

/**
 * Accent colour of your choice (#317), over the 8 themes: one pair per colour (a deep shade on the
 * light themes, a light one on the dark themes, both readable on their surfaces), applied as
 * `--accent` and `--accent-soft` on <html>. « Du thème » keeps each theme's own accent. Amber and
 * red stay out: they mean an alert in the app.
 */

export interface Accent {
	id: string;
	label: string;
	light: string;
	dark: string;
}

export const ACCENTS: readonly Accent[] = [
	{ id: 'theme', label: 'Du thème', light: '', dark: '' },
	{ id: 'bleu', label: 'Bleu', light: '#2743d6', dark: '#8da7f7' },
	{ id: 'petrole', label: 'Pétrole', light: '#0e6470', dark: '#7cc7cf' },
	{ id: 'vert', label: 'Vert', light: '#2f6b45', dark: '#8fc9a0' },
	{ id: 'violet', label: 'Violet', light: '#5b3fa0', dark: '#b9a3f2' },
	{ id: 'prune', label: 'Prune', light: '#8a2f6b', dark: '#e3a3cf' },
	{ id: 'graphite', label: 'Graphite', light: '#2d3440', dark: '#c6ccd6' }
];

const KEY = 'budget:accent';

function load(): string {
	try {
		const v = JSON.parse(localStorage.getItem(KEY) ?? '"theme"') as unknown;
		return typeof v === 'string' && ACCENTS.some((a) => a.id === v) ? v : 'theme';
	} catch {
		return 'theme';
	}
}

export const accentState = $state({ id: load() });

/** Puts the chosen accent on <html> for the theme in place (call again after a theme change). */
export function applyAccent(): void {
	if (typeof document === 'undefined') return;
	const root = document.documentElement;
	const a = ACCENTS.find((x) => x.id === accentState.id);
	if (!a || a.id === 'theme') {
		root.style.removeProperty('--accent');
		root.style.removeProperty('--accent-soft');
		return;
	}
	const color = root.classList.contains('light') ? a.light : a.dark;
	root.style.setProperty('--accent', color);
	root.style.setProperty('--accent-soft', `color-mix(in srgb, ${color} 13%, transparent)`);
}

export function setAccent(id: string): void {
	accentState.id = id;
	persistJson(KEY, id);
	applyAccent();
}
