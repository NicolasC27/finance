import { cssBox, cssViewport, zoomFactor } from './zoom';
/**
 * App-wide tooltip: the browser's own `title` bubble (dark, late, unstyled) is replaced by a light
 * card in the app's colours. One set of listeners on the document: the innermost element under the
 * mouse with a `title`, or an SVG shape with a `<title>` child, shows the card once the mouse has
 * really stopped (the wait restarts while it moves), sooner when it moves on from another tip. Its title is set aside only while the mouse
 * is on it (the native bubble never shows), kept in step with the component that owns it, and put
 * back when the mouse leaves. A keyboard focus shows the same card and leaves the title in place.
 * The card reads in two steps: a one-line heading first, marked « + » when there is more; the detail
 * opens when the mouse moves onto the card or on Shift. Leaving the element starts a short grace,
 * renewed as long as the mouse keeps getting closer to the card, so reaching it is never a race.
 */

const REST = 700;
const NEXT = 200;
const STILL = 3;
const GLIDE = 300;
const GRACE = 450;
const WHOLE = 90;
const CUT = 60;
const GAP = 8;
const MARGIN = 8;
const POINTER_ANCHOR = { width: 200, height: 60 };

interface Box {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

/** Position of a `w` × `h` tip centred above `rect`, below it when there is no room, inside a `vw` × `vh` viewport. */
export function placeTip(rect: Box, w: number, h: number, vw: number, vh: number): { left: number; top: number; below: boolean } {
	const centre = (rect.left + rect.right) / 2;
	const left = Math.max(MARGIN, Math.min(centre - w / 2, vw - w - MARGIN));
	const above = rect.top - GAP - h;
	const below = above < MARGIN;
	const top = below ? Math.min(rect.bottom + GAP, vh - h - MARGIN) : above;
	return { left: Math.round(left), top: Math.round(Math.max(MARGIN, top)), below };
}

/**
 * Top of a card that grew from `old` to height `h` once its detail opened: its edge nearest the
 * element stays put (the bottom when it sat above, the top when below) so it stays under the mouse;
 * without room that way it grows the other way from its old top, within the viewport.
 */
export function grownTop(old: { top: number; bottom: number }, h: number, below: boolean, vh: number): number {
	const top = below ? old.top : old.bottom - h;
	const fitted = top < MARGIN || top + h > vh - MARGIN ? old.top : top;
	return Math.round(Math.max(MARGIN, Math.min(fitted, vh - h - MARGIN)));
}

/** Distance from a point to a box (0 inside it). */
export function boxDistance(x: number, y: number, box: Box): number {
	const dx = Math.max(box.left - x, 0, x - box.right);
	const dy = Math.max(box.top - y, 0, y - box.bottom);
	return Math.hypot(dx, dy);
}

/** How long the mouse has to rest before a card shows: shorter right after another card. */
export const tipDelay = (afterAnotherTip: boolean): number => (afterAnotherTip ? NEXT : REST);

/** The mouse has left the spot where the wait began, which restarts it. */
export const hasMoved = (from: { x: number; y: number }, x: number, y: number): boolean => Math.hypot(x - from.x, y - from.y) > STILL;

/** The pointer moved towards the card by more than a pixel since the last reading. */
export const isApproaching = (before: number, now: number): boolean => now < before - 1;

/**
 * Splits a title into a one-line heading and the detail that unfolds later, only where its author
 * marked it: on the first line break, else on « — ». An unmarked title up to WHOLE characters is shown
 * whole; a longer one gets the start of the text cut on a word as heading, and the whole text as
 * detail (`whole`), which then replaces the heading.
 */
export function splitTip(text: string): { label: string; detail?: string; whole?: boolean } {
	const clean = text.trim();
	const nl = clean.indexOf('\n');
	if (nl > 0) return { label: clean.slice(0, nl).trim(), detail: clean.slice(nl + 1).trim() || undefined };
	const dash = clean.indexOf(' — ');
	if (dash > 0 && dash <= WHOLE) return { label: clean.slice(0, dash).trim(), detail: clean.slice(dash + 3).trim() || undefined };
	if (clean.length <= WHOLE) return { label: clean };
	const space = clean.lastIndexOf(' ', CUT);
	return { label: `${clean.slice(0, space > 12 ? space : CUT).trim()}…`, detail: clean, whole: true };
}

/** An element whose title is set aside while the mouse is on it. */
interface Held {
	title: string | null;
	svgTitle: SVGTitleElement | null;
	watch: MutationObserver;
}

const svgTitleOf = (el: Element) => (el instanceof SVGElement && el.firstElementChild instanceof SVGTitleElement ? el.firstElementChild : null);

/**
 * Elements from `start` up whose title would show natively, innermost first (`held` ones count, their
 * title being set aside). An empty title ends the chain: the browser shows nothing above it either.
 */
function tipChain(start: EventTarget | null, held: Map<Element, Held>): Element[] {
	const chain: Element[] = [];
	for (let el = start instanceof Element ? start : null; el && el !== document.body; el = el.parentElement) {
		if (held.has(el)) chain.push(el);
		else if (el.hasAttribute('title')) {
			if (!el.getAttribute('title')!.trim()) break;
			chain.push(el);
		} else if (svgTitleOf(el)?.textContent?.trim()) chain.push(el);
	}
	return chain;
}

export function installGlobalTip(): () => void {
	const removeAttribute = Element.prototype.removeAttribute;
	const held = new Map<Element, Held>();
	let shown: Element | null = null;
	let card: HTMLElement | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let grace: ReturnType<typeof setTimeout> | undefined;
	/** The card waiting for the mouse to stop, and where the wait began. */
	let armed: { fire: () => void; delay: number; x: number; y: number } | null = null;
	let openMore: (() => void) | null = null;
	let lastHidden = 0;
	let pointer: { x: number; y: number } | null = null;
	/** Where the mouse is headed while the card waits (grace), and how far from the card it was. */
	let pending: { target: EventTarget | null; distance: number } | null = null;

	const cardDistance = (x: number, y: number) => {
		if (!card) return Infinity;
		const z = zoomFactor();
		return boxDistance(x / z, y / z, cssBox(card.getBoundingClientRect()));
	};
	const startGrace = (target: EventTarget | null, x: number, y: number) => {
		clearTimeout(grace);
		pending = { target, distance: cardDistance(x, y) };
		grace = setTimeout(() => {
			const to = pending?.target ?? null;
			pending = null;
			track(to, true);
		}, GRACE);
	};

	const arm = (fire: () => void, delay: number) => {
		clearTimeout(timer);
		armed = { fire, delay, x: pointer?.x ?? 0, y: pointer?.y ?? 0 };
		timer = setTimeout(() => {
			armed = null;
			fire();
		}, delay);
	};

	const hideCard = () => {
		clearTimeout(timer);
		clearTimeout(grace);
		armed = null;
		pending = null;
		openMore = null;
		if (!card) return;
		card.remove();
		card = null;
		lastHidden = performance.now();
	};

	const showCard = (el: Element, text: string, atPointer: boolean, glide: boolean) => {
		hideCard();
		if (!el.isConnected || !text.trim()) return;
		const { label, detail, whole } = splitTip(text);
		card = document.createElement('div');
		card.className = 'app-tip';
		card.setAttribute('aria-hidden', 'true');
		if (glide) card.dataset.glide = '';
		const head = document.createElement('span');
		head.textContent = label;
		card.append(head);
		if (detail) {
			card.dataset.more = '';
			const plus = document.createElement('span');
			plus.className = 'app-tip-plus';
			plus.textContent = '+';
			head.append(plus);
		}
		document.body.append(card);
		const rect = el.getBoundingClientRect();
		const large = rect.width > POINTER_ANCHOR.width || rect.height > POINTER_ANCHOR.height;
		const z = zoomFactor();
		const anchor = atPointer && large && pointer ? { left: pointer.x / z, right: pointer.x / z, top: pointer.y / z - 12, bottom: pointer.y / z + 18 } : cssBox(rect);
		const place = (box: HTMLElement) => {
			const view = cssViewport();
			const pos = placeTip(anchor, box.offsetWidth, box.offsetHeight, view.width, view.height);
			box.style.left = `${pos.left}px`;
			box.style.top = `${pos.top}px`;
			box.toggleAttribute('data-below', pos.below);
		};
		place(card);
		if (!detail) return;
		const box = card;
		openMore = () => {
			openMore = null;
			if (card !== box) return;
			const before = cssBox(box.getBoundingClientRect());
			delete box.dataset.more;
			box.dataset.open = '';
			if (whole) head.textContent = detail;
			else {
				head.lastChild?.remove();
				const more = document.createElement('span');
				more.className = 'app-tip-detail';
				more.textContent = detail;
				box.append(more);
			}
			const grown = cssBox(box.getBoundingClientRect());
			const view = cssViewport();
			box.style.top = `${grownTop(before, grown.bottom - grown.top, box.hasAttribute('data-below'), view.height)}px`;
		};
	};

	const textOf = (el: Element) => {
		const h = held.get(el);
		return (h ? (h.title ?? h.svgTitle?.textContent) : el.getAttribute('title')) ?? '';
	};

	const release = (el: Element) => {
		const h = held.get(el);
		if (!h) return;
		held.delete(el);
		h.watch.disconnect();
		delete (el as { removeAttribute?: unknown }).removeAttribute;
		if (h.title !== null && !el.hasAttribute('title')) el.setAttribute('title', h.title);
		if (h.svgTitle && !h.svgTitle.isConnected && el.isConnected && !svgTitleOf(el)) el.insertBefore(h.svgTitle, el.firstChild);
	};

	const hold = (el: Element) => {
		const title = el.getAttribute('title');
		const svgTitle = title === null ? svgTitleOf(el) : null;
		const watch = new MutationObserver(() => {
			const h = held.get(el);
			if (!h) return;
			if (el.hasAttribute('title')) {
				h.title = el.getAttribute('title');
				removeAttribute.call(el, 'title');
			}
			if (card && shown === el) showCard(el, textOf(el), true, true);
		});
		held.set(el, { title, svgTitle, watch });
		if (title !== null) {
			removeAttribute.call(el, 'title');
			watch.observe(el, { attributes: true, attributeFilter: ['title'] });
			(el as { removeAttribute: (name: string) => void }).removeAttribute = (name: string) => {
				const h = held.get(el);
				if (h && name.toLowerCase() === 'title') h.title = null;
				removeAttribute.call(el, name);
			};
		}
		if (svgTitle) {
			watch.observe(svgTitle, { characterData: true, childList: true, subtree: true });
			svgTitle.remove();
		}
	};

	/** Sets aside every title on the way from `target` up, puts back the others, and points the card at the innermost one. */
	const track = (target: EventTarget | null, now = false) => {
		clearTimeout(grace);
		pending = null;
		if (!now && card && pointer && (card.dataset.more !== undefined || card.dataset.open !== undefined) && tipChain(target, held)[0] !== shown) {
			startGrace(target, pointer.x, pointer.y);
			return;
		}
		const chain = tipChain(target, held);
		for (const el of [...held.keys()]) if (!chain.includes(el)) release(el);
		for (const el of chain) if (!held.has(el)) hold(el);
		const inner = chain[0] ?? null;
		if (inner === shown) return;
		const glide = !!card || performance.now() - lastHidden < GLIDE;
		hideCard();
		shown = inner;
		if (!inner) return;
		arm(() => shown === inner && showCard(inner, textOf(inner), true, glide), tipDelay(glide));
	};

	const leaveAll = () => {
		hideCard();
		shown = null;
		for (const el of [...held.keys()]) release(el);
	};

	const over = (e: PointerEvent) => {
		if (e.pointerType !== 'mouse') return;
		pointer = { x: e.clientX, y: e.clientY };
		if (card && e.target instanceof Node && card.contains(e.target)) {
			clearTimeout(grace);
			pending = null;
			openMore?.();
			return;
		}
		track(e.target);
	};
	const key = (e: KeyboardEvent) => {
		if (e.key === 'Shift' && openMore) openMore();
		else if (e.key !== 'Shift') hideCard();
	};
	const move = (e: PointerEvent) => {
		if (!card) pointer = { x: e.clientX, y: e.clientY };
		if (armed && e.pointerType === 'mouse' && hasMoved(armed, e.clientX, e.clientY)) arm(armed.fire, armed.delay);
		if (!pending || e.pointerType !== 'mouse') return;
		const distance = cardDistance(e.clientX, e.clientY);
		if (isApproaching(pending.distance, distance)) startGrace(pending.target, e.clientX, e.clientY);
		else if (pending) pending.distance = Math.min(pending.distance, distance);
	};
	const out = (e: PointerEvent) => {
		if (e.pointerType === 'mouse' && !e.relatedTarget) leaveAll();
	};
	const focusIn = (e: FocusEvent) => {
		const el = e.target instanceof Element && e.target.matches(':focus-visible') ? e.target : null;
		if (!el || held.size || !el.getAttribute('title')?.trim()) return;
		shown = el;
		showCard(el, textOf(el), false, !!card);
	};
	const focusOut = (e: FocusEvent) => {
		if (shown === e.target && !held.has(e.target as Element)) {
			shown = null;
			hideCard();
		}
	};

	const press = (e: PointerEvent) => {
		if (!(card && e.target instanceof Node && card.contains(e.target))) hideCard();
	};

	const doc: [string, EventListener, boolean][] = [
		['pointerover', over as EventListener, false],
		['pointermove', move as EventListener, false],
		['pointerout', out as EventListener, false],
		['pointerdown', press as EventListener, true],
		['keydown', key as EventListener, true],
		['wheel', hideCard, true],
		['scroll', hideCard, true],
		['focusin', focusIn as EventListener, false],
		['focusout', focusOut as EventListener, false]
	];
	for (const [type, fn, capture] of doc) document.addEventListener(type, fn, { capture, passive: true });
	window.addEventListener('blur', leaveAll);
	return () => {
		leaveAll();
		for (const [type, fn, capture] of doc) document.removeEventListener(type, fn, { capture });
		window.removeEventListener('blur', leaveAll);
	};
}
