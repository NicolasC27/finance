/** Brings a settings section into view and flashes it (account cards, #314). */
export function focusSection(id: string): void {
	const el = document.getElementById(id);
	if (!el) return;
	el.scrollIntoView({ block: 'start', behavior: 'smooth' });
	el.classList.remove('section-flash');
	void el.offsetWidth;
	el.classList.add('section-flash');
	el.querySelector<HTMLElement>('input:not([type=hidden]), button')?.focus({ preventScroll: true });
}
