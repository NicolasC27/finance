import { setCategoryPalette } from './categories';

/** Palette of the category colours as a signal: a theme change re-tones every colour reader at once. */
const palette = $state({ mode: 'base' as 'light' | 'dark' | 'base' });

export function applyCategoryPalette(mode: 'light' | 'dark'): void {
	palette.mode = mode;
	setCategoryPalette(mode, () => {
		void palette.mode;
	});
}
