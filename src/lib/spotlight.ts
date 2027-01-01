/**
 * Shows the reader where a change lives (« Voir » in Nouveautés, #242): once the page is on screen,
 * the element matching `target` (else the page header) scrolls into view and gets a pulsing accent
 * ring for a few seconds. Elements already present before the page change are skipped, so the ring
 * never lands on the page being left.
 */

const FALLBACK = '.page-head, main h1';
const WAIT_MS = 2500;
const RING_MS = 3200;

function find(selector: string | undefined, stale: ReadonlySet<Element>): HTMLElement | null {
	for (const sel of [selector, FALLBACK]) {
		if (!sel) continue;
		const el = [...document.querySelectorAll<HTMLElement>(sel)].find((e) => !stale.has(e) && e.isConnected && e.offsetParent !== null);
		if (el) return el;
	}
	return null;
}

/** Snapshot of the elements the page being left could match: call it before navigating. */
export function staleTargets(selector?: string): Set<Element> {
	if (typeof document === 'undefined') return new Set();
	return new Set(document.querySelectorAll([selector, FALLBACK].filter(Boolean).join(', ')));
}

/** Waits for the target to appear, scrolls to it and rings it. */
export function spotlight(selector: string | undefined, stale: ReadonlySet<Element> = new Set()): void {
	if (typeof document === 'undefined') return;
	const start = performance.now();
	const reduce = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
	const tick = () => {
		const el = find(selector, stale);
		if (!el) {
			if (performance.now() - start < WAIT_MS) requestAnimationFrame(tick);
			return;
		}
		el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
		el.classList.remove('cl-spot');
		void el.offsetWidth;
		el.classList.add('cl-spot');
		setTimeout(() => el.classList.remove('cl-spot'), RING_MS);
	};
	setTimeout(tick, 120);
}
