<script lang="ts">
	import { tick } from 'svelte';
	import { completions, evaluate, forField, formatResult, hasOperation, prettify, selectionSum, withPicked, wordAt, type SelectionSum } from '$lib/calculator';
	import type { CalcName } from '$lib/calculatorNames';
	import { calcNames, calcScope } from '$lib/calculatorNames.svelte';
	import { calc, calcField, clearTape, closeCalculator, commitLine, detachField, pickAmount, setCalcPosition, toggleKeys, writeToField } from '$lib/calculator.svelte';
	import { isPrivate } from '$lib/format';
	import { showToast, uiState } from '$lib/ui.svelte';
	import { cssViewport, toCss } from '$lib/zoom';

	/**
	 * Floating calculator (#438), mounted once at the root: a small panel over every page and every
	 * dialog, never modal. It is typed in (the result follows), keeps a tape, writes its result back
	 * into the amount field `=` was pressed in, and takes amounts clicked on the page (Alt+click
	 * anywhere, or the pick button then a click). Names stand for values of the app (#441) and
	 * portage conversions (#443), offered while typing; a text selection of the page shows the sum
	 * of its amounts (#442); a result can start a quick expense entry (#444).
	 */

	const EDGE = 8;
	const KEYS = ['C', '⌫', '%', '÷', '7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '+', '0', ',', '( )', '='] as const;
	const KEY_LABELS: Record<string, string> = { C: 'Effacer la ligne', '⌫': 'Effacer un caractère', '%': 'Pour cent', '÷': 'Diviser', '×': 'Multiplier', '−': 'Soustraire', '+': 'Ajouter', ',': 'Virgule', '( )': 'Parenthèse', '=': 'Calculer' };

	let panel = $state<HTMLDivElement>();
	let line = $state<HTMLInputElement>();
	let tapeBox = $state<HTMLDivElement>();
	let width = $state(0);
	let height = $state(0);
	let viewport = $state({ width: 0, height: 0 });
	let dragging = $state<{ x: number; y: number } | null>(null);
	let error = $state('');

	/** Caret in the line, to know which name is being typed. */
	let caret = $state(0);
	/** Whole list of names asked with the header button. */
	let listing = $state(false);
	let highlighted = $state(0);
	/** Sum of the amounts in the text selected on the page. */
	let selection = $state<SelectionSum | null>(null);

	const names = $derived(calc.open ? calcNames() : []);
	const scope = $derived(calcScope(names));
	const live = $derived(evaluate(calc.text, true, scope));
	const pending = $derived('value' in live && hasOperation(calc.text, scope));
	const target = $derived(calcField());
	const typing = $derived(wordAt(calc.text, caret));
	const offered = $derived.by((): CalcName[] => {
		if (listing) return names;
		if (!typing || /^(x|de)$/i.test(typing.word)) return [];
		const found = completions(names, typing.word);
		return found.length === 1 && found[0]!.name === typing.word.toLowerCase() && !found[0]!.fn ? [] : found;
	});
	const place = $derived.by(() => {
		const at = dragging ?? calc.pos;
		if (!at || viewport.width === 0) return null;
		return { x: Math.max(EDGE, Math.min(at.x, viewport.width - width - EDGE)), y: Math.max(EDGE, Math.min(at.y, viewport.height - height - EDGE)) };
	});

	function measure() {
		viewport = cssViewport();
	}

	$effect(() => {
		void calc.focus;
		if (!calc.open) return;
		measure();
		void tick().then(() => {
			if (!line) return;
			line.focus();
			line.setSelectionRange(line.value.length, line.value.length);
		});
	});

	$effect(() => {
		void calc.tape.length;
		const box = tapeBox;
		if (calc.open && box) void tick().then(() => box.scrollTo({ top: box.scrollHeight }));
	});

	$effect(() => {
		document.documentElement.classList.toggle('calc-picking', calc.open && calc.picking);
		return () => document.documentElement.classList.remove('calc-picking');
	});

	function setLine(text: string, at = text.length) {
		calc.text = text;
		caret = at;
		highlighted = 0;
		error = '';
		void tick().then(() => {
			line?.focus();
			line?.setSelectionRange(at, at);
		});
	}

	function readCaret() {
		caret = line?.selectionStart ?? calc.text.length;
	}

	function useName(n: CalcName) {
		const written = n.fn ? `${n.name}(` : n.name;
		const from = !listing && typing ? typing.start : (line?.selectionStart ?? calc.text.length);
		const to = !listing && typing ? typing.end : (line?.selectionEnd ?? from);
		listing = false;
		setLine(calc.text.slice(0, from) + written + calc.text.slice(to), from + written.length);
	}

	function shownValue(n: CalcName): string {
		if (n.fn) return `${n.name}( )`;
		return isPrivate() ? '•••' : formatResult(n.value ?? 0);
	}

	function toExpense() {
		if (!('value' in live)) return;
		uiState.quickEntryText = `${forField(Math.abs(live.value), false)} `;
		closeCalculator();
		uiState.quickEntryOpen = true;
	}

	let selectionFrame = 0;
	function onSelection() {
		if (!calc.open) return;
		cancelAnimationFrame(selectionFrame);
		selectionFrame = requestAnimationFrame(() => {
			const picked = document.getSelection();
			const inside = (node: Node | null | undefined) => (node instanceof Element ? node : node?.parentElement)?.closest('[data-calculator]');
			if (!picked || inside(picked.anchorNode) || inside(document.activeElement)) return;
			selection = picked.isCollapsed ? null : selectionSum(picked.toString());
		});
	}

	function typed(e: Event) {
		const el = e.currentTarget as HTMLInputElement;
		setLine(prettify(el.value), el.selectionStart ?? el.value.length);
	}

	function insert(text: string) {
		const from = line?.selectionStart ?? calc.text.length;
		const to = line?.selectionEnd ?? from;
		setLine(calc.text.slice(0, from) + text + calc.text.slice(to), from + text.length);
	}

	function parenthesis(): string {
		const before = calc.text.slice(0, line?.selectionStart ?? calc.text.length);
		const open = (before.match(/\(/g)?.length ?? 0) - (before.match(/\)/g)?.length ?? 0);
		return open > 0 && /[\d,.%)]\s*$/.test(before) ? ')' : '(';
	}

	function confirm() {
		const done = target ? writeToField() : commitLine() !== null;
		if (done) {
			error = '';
			return;
		}
		const strict = evaluate(calc.text, false, scope);
		error = 'error' in strict ? strict.error : '';
	}

	function press(key: (typeof KEYS)[number]) {
		if (key === 'C') setLine('');
		else if (key === '=') confirm();
		else if (key === '( )') insert(parenthesis());
		else if (key === '⌫') {
			const from = line?.selectionStart ?? calc.text.length;
			const to = line?.selectionEnd ?? from;
			if (from !== to) setLine(calc.text.slice(0, from) + calc.text.slice(to), from);
			else if (from > 0) setLine(calc.text.slice(0, from - 1) + calc.text.slice(from), from - 1);
		} else insert(key);
	}

	function onKeydown(e: KeyboardEvent) {
		e.stopPropagation();
		if (e.key === 'Escape') {
			e.preventDefault();
			if (listing) listing = false;
			else if (calc.picking) calc.picking = false;
			else closeCalculator();
		} else if (offered.length > 0 && e.target === line && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
			e.preventDefault();
			highlighted = (highlighted + (e.key === 'ArrowDown' ? 1 : offered.length - 1)) % offered.length;
		} else if (offered.length > 0 && e.target === line && e.key === 'Tab' && !e.shiftKey) {
			e.preventDefault();
			useName(offered[Math.min(highlighted, offered.length - 1)]!);
		} else if ((e.key === 'Enter' || e.key === '=') && e.target === line) {
			e.preventDefault();
			confirm();
		}
	}

	async function copyResult() {
		if (!('value' in live)) return;
		try {
			await navigator.clipboard.writeText(String(live.value).replace('.', ','));
			showToast(`Copié : ${formatResult(live.value)}`);
		} catch {
			showToast('Copie refusée par le navigateur');
		}
	}

	function reuse(value: number) {
		setLine(withPicked(calc.text, value));
	}

	$effect(() => {
		if (!calc.open) {
			selection = null;
			listing = false;
		}
	});

	function onPageClick(e: MouseEvent) {
		const el = e.target instanceof Element ? e.target : null;
		if (!el || el.closest('[data-calculator]')) return;
		const picking = calc.open && calc.picking;
		if (!picking && !(e.altKey && !e.ctrlKey && !e.metaKey && e.button === 0)) return;
		const found = pickAmount(el, e.clientX, e.clientY);
		if (found || picking) {
			e.preventDefault();
			e.stopPropagation();
		}
		if (found) error = '';
		else if (picking) showToast('Pas de montant à cet endroit');
	}

	function dragStart(e: PointerEvent) {
		if (!panel || e.button !== 0 || (e.target as Element).closest('button')) return;
		const box = panel.getBoundingClientRect();
		const origin = { x: toCss(box.left), y: toCss(box.top) };
		const from = { x: e.clientX, y: e.clientY };
		const handle = e.currentTarget as HTMLElement;
		try {
			handle.setPointerCapture(e.pointerId);
		} catch {
			return;
		}
		measure();
		const move = (m: PointerEvent) => {
			dragging = { x: origin.x + toCss(m.clientX - from.x), y: origin.y + toCss(m.clientY - from.y) };
		};
		const end = () => {
			handle.removeEventListener('pointermove', move);
			handle.removeEventListener('pointerup', end);
			handle.removeEventListener('pointercancel', end);
			if (dragging && place) setCalcPosition(place);
			dragging = null;
		};
		handle.addEventListener('pointermove', move);
		handle.addEventListener('pointerup', end);
		handle.addEventListener('pointercancel', end);
	}
</script>

<svelte:window onclickcapture={onPageClick} onresize={measure} />
<svelte:document onselectionchange={onSelection} />

{#if calc.open}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		bind:this={panel}
		bind:offsetWidth={width}
		bind:offsetHeight={height}
		class="calc"
		class:calc-placed={place !== null}
		class:calc-dragging={dragging !== null}
		style:left={place ? `${place.x}px` : null}
		style:top={place ? `${place.y}px` : null}
		role="dialog"
		aria-label="Calculatrice"
		tabindex="-1"
		data-calculator
		data-modal-free
		onkeydown={onKeydown}
	>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="calc-head" onpointerdown={dragStart} ondblclick={() => setCalcPosition(null)} title="Glisse pour déplacer · double-clic : retour dans le coin">
			<span class="label-xs mr-auto whitespace-nowrap">Calculatrice</span>
			{#if names.length > 0}
				<button type="button" class="calc-icon press" class:calc-icon-on={listing} aria-pressed={listing} aria-label="Tes chiffres par leur nom" title="Tes chiffres par leur nom : solde, paie, tjm… et les conversions net( ), jours( ). Tape le début d’un nom, Tab le complète" onclick={() => { listing = !listing; highlighted = 0; line?.focus(); }}>
					<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h6M4 12h6M4 17h6M14 8l6 8M20 8l-6 8" /></svg>
				</button>
			{/if}
			<button type="button" class="calc-icon press" class:calc-icon-on={calc.picking} aria-pressed={calc.picking} aria-label="Prendre un montant sur la page" title="Prendre un montant sur la page : clique-le, plusieurs clics s’additionnent (ou Alt+clic, même calculatrice fermée)" onclick={() => (calc.picking = !calc.picking)}>
				<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m14 6 4 4M16.5 3.5a2.1 2.1 0 0 1 3 3L17 9l-3-3zM14 6l-9 9v4h4l9-9" /></svg>
			</button>
			<button type="button" class="calc-icon press" class:calc-icon-on={calc.keys} aria-pressed={calc.keys} aria-label="Afficher les touches" title={calc.keys ? 'Cacher les touches' : 'Afficher les touches'} onclick={toggleKeys}>
				<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M9 9h.01M15 9h.01M9 15h.01M15 15h.01M12 12h.01" /></svg>
			</button>
			<button type="button" class="calc-icon press" aria-label="Fermer la calculatrice" title="Fermer (Échap)" onclick={closeCalculator}>
				<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
			</button>
		</div>

		{#if offered.length > 0}
			<div class="calc-tape calc-names" role="listbox" aria-label="Noms">
				{#each offered as n, i (n.name)}
					<button type="button" role="option" aria-selected={i === highlighted} class="calc-past press" class:calc-past-on={i === highlighted} title={n.hint ?? n.label} onpointerdown={(e) => e.preventDefault()} onclick={() => useName(n)}>
						<span class="truncate"><b class="font-medium">{n.name}</b> <span class="text-secondary">· {n.label}</span></span>
						<span class="tabular shrink-0 text-secondary">{shownValue(n)}</span>
					</button>
				{/each}
			</div>
		{:else}
		<div class="calc-tape" bind:this={tapeBox}>
			{#each calc.tape as past, i (i)}
				<button type="button" class="calc-past press" title="Reprendre ce résultat sur la ligne" onclick={() => reuse(past.value)}>
					<span class="truncate text-secondary">{isPrivate() ? '•••' : past.text}</span>
					<span class="tabular shrink-0">= {isPrivate() ? '•••' : formatResult(past.value)}</span>
				</button>
			{:else}
				<p class="meta-xs px-1 py-0.5">Tape un calcul, par exemple <span class="tabular">1200 × 12</span>, <span class="tabular">850 + 20 %</span>{#if names.length > 0} ou <span class="tabular">{names[0]!.name} − 500</span>{/if}.</p>
			{/each}
			{#if calc.tape.length > 0}<button type="button" class="calc-link self-end px-1" onclick={clearTape}>vider le ruban</button>{/if}
		</div>
		{/if}

		{#if selection}
			<button type="button" class="calc-selection press" title="Somme des montants du texte sélectionné sur la page : clique pour l’ajouter au calcul" data-calculator-selection onpointerdown={(e) => e.preventDefault()} onclick={() => selection && reuse(selection.sum)}>
				<span class="truncate text-secondary">{selection.count} sél. · moy. <span class="tabular">{isPrivate() ? '•••' : formatResult(Math.round(selection.average * 100) / 100)}</span></span>
				<span class="tabular shrink-0 font-medium">Σ {isPrivate() ? '•••' : formatResult(selection.sum)}</span>
			</button>
		{/if}

		<input
			bind:this={line}
			class="calc-line input-surface tabular"
			type="text"
			inputmode="decimal"
			autocomplete="off"
			spellcheck="false"
			aria-label="Calcul"
			aria-invalid={error !== ''}
			placeholder="0"
			value={calc.text}
			oninput={typed}
			onkeyup={readCaret}
			onclick={readCaret}
		/>

		<div class="calc-result">
			{#if error}
				<span class="meta-xs" style="color: var(--amber);" role="alert">{error}</span>
			{:else if 'value' in live}
				<button type="button" class="calc-value tabular press" class:calc-value-idle={!pending} title="Copier le résultat" onclick={copyResult}>= {formatResult(live.value)}</button>
			{:else}
				<span class="meta-xs">{live.error || ' '}</span>
			{/if}
			{#if 'value' in live && !error && !target}
				<button type="button" class="calc-link ml-auto" title="Saisir une dépense de ce montant" onclick={toExpense}>→ dépense</button>
			{/if}
			{#if target}
				<button type="button" class="btn btn-primary btn-sm ml-auto" disabled={!('value' in live)} onclick={confirm}>Insérer</button>
			{/if}
		</div>

		{#if target}
			<p class="calc-target meta-xs">
				<span class="truncate" title="Entrée écrit le résultat dans ce champ et ferme la calculatrice">Entrée → {target.label}</span>
				<button type="button" class="calc-link shrink-0" onclick={detachField}>détacher</button>
			</p>
		{/if}

		{#if calc.keys}
			<div class="calc-keys">
				{#each KEYS as key (key)}
					<button type="button" class="calc-key tabular press" class:calc-key-op={!/^[0-9,]$/.test(key)} class:calc-key-go={key === '='} aria-label={KEY_LABELS[key] ?? key} onpointerdown={(e) => e.preventDefault()} onclick={() => press(key)}>{key}</button>
				{/each}
			</div>
		{/if}
	</div>
{/if}

<style>
	.calc {
		position: fixed;
		right: 16px;
		bottom: 16px;
		z-index: 84;
		display: flex;
		width: 248px;
		flex-direction: column;
		gap: 6px;
		padding: 8px;
		border: 1px solid var(--hairline);
		border-radius: 14px;
		background-color: var(--surface);
		box-shadow: 0 10px 32px light-dark(rgb(0 0 0 / 0.16), rgb(0 0 0 / 0.45));
		animation: calc-in var(--motion-base) var(--ease-spring);
		user-select: none;
	}
	.calc-placed {
		right: auto;
		bottom: auto;
	}
	.calc-dragging {
		user-select: none;
	}
	@keyframes calc-in {
		from {
			opacity: 0;
			transform: scale(0.96) translateY(4px);
		}
	}
	.calc-head {
		display: flex;
		align-items: center;
		gap: 4px;
		padding-left: 4px;
		cursor: grab;
		touch-action: none;
	}
	.calc-dragging .calc-head {
		cursor: grabbing;
	}
	.calc-icon {
		display: flex;
		width: 24px;
		height: 24px;
		cursor: pointer;
		align-items: center;
		justify-content: center;
		border-radius: 9999px;
		color: var(--text-2);
	}
	.calc-icon:hover {
		background-color: var(--surface-hover);
		color: var(--text);
	}
	.calc-icon-on {
		color: var(--accent);
	}
	.calc-tape {
		display: flex;
		max-height: 100px;
		flex-direction: column;
		overflow-y: auto;
		font-size: 11px;
	}
	.calc-past {
		display: flex;
		cursor: pointer;
		justify-content: space-between;
		gap: 8px;
		border-radius: 6px;
		padding: 2px 4px;
		text-align: left;
	}
	.calc-past:hover,
	.calc-past-on {
		background-color: var(--surface-hover);
	}
	.calc-names {
		max-height: 132px;
	}
	.calc-selection {
		display: flex;
		cursor: pointer;
		justify-content: space-between;
		gap: 8px;
		border: 1px dashed var(--hairline);
		border-radius: 8px;
		padding: 3px 6px;
		font-size: 11px;
		text-align: left;
	}
	.calc-selection:hover {
		background-color: var(--surface-hover);
	}
	.calc-line {
		user-select: text;
		width: 100%;
		min-height: 32px;
		text-align: right;
		font-size: 14px;
	}
	.calc-result {
		display: flex;
		min-height: 26px;
		align-items: center;
		gap: 8px;
		padding: 0 4px;
	}
	.calc-value {
		cursor: copy;
		font-size: 17px;
		font-weight: 500;
		color: var(--text);
	}
	.calc-value-idle {
		color: var(--text-2);
		font-weight: 400;
	}
	.calc-link {
		cursor: pointer;
		font-size: 11px;
		color: var(--text-2);
		text-decoration: underline;
		text-underline-offset: 2px;
	}
	.calc-link:hover {
		color: var(--text);
	}
	.calc-target {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		padding: 0 4px;
	}
	.calc-keys {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		gap: 4px;
	}
	.calc-key {
		min-height: 28px;
		cursor: pointer;
		border: 1px solid var(--hairline);
		border-radius: 8px;
		font-size: 13px;
		color: var(--text);
	}
	.calc-key:hover {
		background-color: var(--surface-hover);
	}
	.calc-key-op {
		color: var(--text-2);
		background-color: var(--surface-2);
	}
	.calc-key-go {
		border-color: var(--text);
		background-color: var(--text);
		color: var(--bg);
	}
	.calc-key-go:hover {
		background-color: color-mix(in srgb, var(--text) 86%, transparent);
	}
	:global(html.calc-picking body *:not([data-calculator], [data-calculator] *)) {
		cursor: crosshair !important;
	}
	@media (max-width: 1023px) {
		.calc {
			bottom: calc(72px + env(safe-area-inset-bottom));
		}
	}
	@media (max-width: 639px) {
		.calc,
		.calc.calc-placed {
			top: auto !important;
			right: 8px;
			bottom: calc(72px + env(safe-area-inset-bottom));
			left: 8px !important;
			width: auto;
		}
		.calc-head {
			cursor: default;
		}
		.calc-key {
			min-height: 38px;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.calc {
			animation: none;
		}
	}
</style>
