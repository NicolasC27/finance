<script lang="ts">
	import type { PDFDocumentProxy } from 'pdfjs-dist';

	/**
	 * PDF drawn by pdf.js in the app's own document window: the pages fill the width, the mouse
	 * drags the page around (grab), the wheel scrolls, Ctrl + wheel or the buttons zoom, « Page »
	 * shows a whole page. When pdf.js cannot load, `onfail` lets the window fall back to the
	 * browser's viewer.
	 */
	let { file, onfail }: { file: Blob; onfail: () => void } = $props();

	const MAX_PAGES = 40;
	const ZOOMS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 2.5, 3, 4];

	let box = $state<HTMLDivElement | null>(null);
	let pages = $state<HTMLDivElement | null>(null);
	let doc = $state.raw<PDFDocumentProxy | null>(null);
	let zoom = $state(1);
	let mode = $state<'width' | 'page' | 'free'>('width');
	let count = $state(0);
	let width = $state(0);
	let height = $state(0);
	let dragging = $state(false);

	$effect(() => {
		let cancelled = false;
		let task: { destroy: () => Promise<void> } | null = null;
		(async () => {
			try {
				const pdfjs = await import('pdfjs-dist');
				pdfjs.GlobalWorkerOptions.workerSrc = '/__pdf-worker.mjs';
				const data = new Uint8Array(await file.arrayBuffer());
				if (cancelled) return;
				const loading = pdfjs.getDocument({ data, enableXfa: false });
				task = loading;
				const d = await loading.promise;
				if (cancelled) return;
				doc = d;
				count = d.numPages;
			} catch (e) {
				if (cancelled) return;
				console.warn('[pdf-view] lecteur intégré indisponible, lecteur du navigateur à la place :', e);
				onfail();
			}
		})();
		return () => {
			cancelled = true;
			generation++;
			doc = null;
			void task?.destroy();
		};
	});

	$effect(() => {
		if (!box) return;
		const ro = new ResizeObserver(() => {
			width = box!.clientWidth;
			height = box!.clientHeight;
		});
		ro.observe(box);
		return () => ro.disconnect();
	});

	let renderTimer: ReturnType<typeof setTimeout> | null = null;
	/** Each render bumps it; an older render that finishes late is dropped. */
	let generation = 0;
	/** Largest canvas side and area drawn (browsers fail beyond about 16 k px or 268 M px²). */
	const MAX_SIDE = 8192;
	const MAX_AREA = 40_000_000;
	$effect(() => {
		const d = doc;
		const z = zoom;
		const m = mode;
		const w = width;
		const h = height;
		if (!d || !pages || !w) return;
		if (renderTimer) clearTimeout(renderTimer);
		renderTimer = setTimeout(() => void draw(d, z, m, w, h), 80);
	});

	async function draw(d: PDFDocumentProxy, z: number, m: typeof mode, w: number, h: number) {
		const host = pages;
		if (!host) return;
		const mine = ++generation;
		const first = await d.getPage(1);
		const base = first.getViewport({ scale: 1 });
		const fit = m === 'page' ? Math.min((w - 32) / base.width, (h - 24) / base.height) : (w - 32) / base.width;
		const scale = m === 'free' ? fit * z : fit;
		const canvases: HTMLCanvasElement[] = [];
		for (let n = 1; n <= Math.min(d.numPages, MAX_PAGES); n++) {
			if (mine !== generation) return;
			const page = n === 1 ? first : await d.getPage(n);
			const vp = page.getViewport({ scale });
			const ratio = Math.min(window.devicePixelRatio || 1, MAX_SIDE / vp.width, MAX_SIDE / vp.height, Math.sqrt(MAX_AREA / (vp.width * vp.height)));
			const c = document.createElement('canvas');
			c.width = Math.max(1, Math.floor(vp.width * ratio));
			c.height = Math.max(1, Math.floor(vp.height * ratio));
			c.style.width = `${Math.floor(vp.width)}px`;
			c.style.height = `${Math.floor(vp.height)}px`;
			c.className = 'pdf-page';
			await page.render({ canvas: c, viewport: vp, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined }).promise;
			if (mine !== generation) return;
			canvases.push(c);
		}
		if (mine === generation) host.replaceChildren(...canvases);
	}

	function step(dir: 1 | -1) {
		const i = ZOOMS.findIndex((v) => v >= zoom - 0.001);
		zoom = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, (i < 0 ? ZOOMS.length - 1 : i) + dir))]!;
		mode = 'free';
	}

	function onWheel(e: WheelEvent) {
		if (!e.ctrlKey) return;
		e.preventDefault();
		step(e.deltaY < 0 ? 1 : -1);
	}

	let start: { x: number; y: number; left: number; top: number } | null = null;
	function down(e: PointerEvent) {
		if (e.button !== 0 || !box) return;
		start = { x: e.clientX, y: e.clientY, left: box.scrollLeft, top: box.scrollTop };
		dragging = true;
		box.setPointerCapture(e.pointerId);
	}
	function move(e: PointerEvent) {
		if (!start || !box) return;
		box.scrollLeft = start.left - (e.clientX - start.x);
		box.scrollTop = start.top - (e.clientY - start.y);
	}
	function up(e: PointerEvent) {
		start = null;
		dragging = false;
		box?.releasePointerCapture(e.pointerId);
	}

	function key(e: KeyboardEvent) {
		if (!box) return;
		const moves: Record<string, [number, number]> = { ArrowDown: [0, 60], ArrowUp: [0, -60], ArrowLeft: [-60, 0], ArrowRight: [60, 0], PageDown: [0, box.clientHeight * 0.9], PageUp: [0, -box.clientHeight * 0.9] };
		if (e.key === '+' || e.key === '=') return step(1);
		if (e.key === '-') return step(-1);
		const m = moves[e.key];
		if (!m) return;
		e.preventDefault();
		box.scrollBy({ left: m[0], top: m[1] });
	}
</script>

<div class="flex h-full flex-col">
	<div class="pdf-tools flex flex-none flex-wrap items-center gap-1 border-b px-3 py-1.5 text-[12px]">
		<button type="button" class="btn btn-ghost btn-sm" aria-label="Dézoomer" onclick={() => step(-1)}>−</button>
		<span class="tabular w-12 text-center">{mode === 'free' ? `${Math.round(zoom * 100)} %` : mode === 'width' ? 'largeur' : 'page'}</span>
		<button type="button" class="btn btn-ghost btn-sm" aria-label="Zoomer" onclick={() => step(1)}>+</button>
		<button type="button" class="btn btn-ghost btn-sm {mode === 'width' ? 'is-on' : ''}" onclick={() => ((mode = 'width'), (zoom = 1))}>Largeur</button>
		<button type="button" class="btn btn-ghost btn-sm {mode === 'page' ? 'is-on' : ''}" onclick={() => ((mode = 'page'), (zoom = 1))}>Page entière</button>
		<span class="min-w-0 flex-1"></span>
		<span class="meta-xs">{count ? `${count} page${count > 1 ? 's' : ''}${count > MAX_PAGES ? ` (${MAX_PAGES} affichées)` : ''} · glisser pour se déplacer · Ctrl + molette pour zoomer` : 'Lecture du PDF…'}</span>
	</div>
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
	<div
		bind:this={box}
		class="pdf-box min-h-0 flex-1 overflow-auto {dragging ? 'is-dragging' : ''}"
		tabindex="0"
		role="document"
		aria-label="Document PDF"
		onwheel={onWheel}
		onpointerdown={down}
		onpointermove={move}
		onpointerup={up}
		onpointercancel={up}
		onkeydown={key}
	>
		<div bind:this={pages} class="pdf-pages"></div>
	</div>
</div>

<style>
	.pdf-tools {
		border-color: var(--hairline);
	}
	.pdf-tools :global(.is-on) {
		color: var(--accent);
	}
	.pdf-box {
		cursor: grab;
		background-color: color-mix(in srgb, var(--text) 8%, var(--surface));
		user-select: none;
		outline: none;
	}
	.pdf-box.is-dragging {
		cursor: grabbing;
	}
	.pdf-pages {
		display: flex;
		width: max-content;
		min-width: 100%;
		flex-direction: column;
		align-items: center;
		gap: 12px;
		padding: 12px 16px;
	}
	.pdf-pages :global(.pdf-page) {
		background: white;
		box-shadow: 0 1px 6px rgba(0, 0, 0, 0.25);
	}
</style>
