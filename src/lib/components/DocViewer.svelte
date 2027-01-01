<script lang="ts">
	import { modal } from '$lib/actions/modal';
	import { closeDocView, docView, shownFile } from '$lib/docViewer.svelte';
	import PdfCanvasView from './PdfCanvasView.svelte';
	import { flagValue, readFlagsState } from '$lib/readFlags.svelte';
	import { isFlagged } from '$lib/readFlags';

	/**
	 * Window showing a document over the page (#282, #284): the PDF or the picture, a link to the
	 * site it comes from, a download. Escape or a click outside closes it. Large by default, full
	 * screen with « Agrandir » (remembered); the PDF is drawn by the app (drag to move, Ctrl + wheel
	 * to zoom), the browser's viewer only when that fails.
	 */

	const FULL_KEY = 'budget:doc-viewer-full';
	let full = $state((() => {
		try {
			return localStorage.getItem(FULL_KEY) === '1';
		} catch {
			return false;
		}
	})());
	let native = $state(false);
	function toggleFull() {
		full = !full;
		try {
			localStorage.setItem(FULL_KEY, full ? '1' : '0');
		} catch {
			/* storage unavailable: the choice lasts until the window closes */
		}
	}
</script>

<div class="viewer-overlay fixed inset-0 z-[60] flex items-center justify-center {full ? 'p-0' : 'p-3'}" role="presentation" onclick={(e) => e.target === e.currentTarget && closeDocView()}>
	<div class="flex w-full flex-col overflow-hidden border {full ? 'h-full rounded-none' : `h-[95vh] rounded-lg ${docView.facts.length ? 'max-w-[1500px]' : 'max-w-[1200px]'}`}" style="border-color: var(--hairline); background-color: var(--surface);" role="dialog" aria-modal="true" aria-labelledby="doc-title" use:modal={{ onEscape: closeDocView }}>
		<header class="flex flex-none items-center gap-2 border-b px-4 py-2" style="border-color: var(--hairline);">
			<h2 id="doc-title" class="min-w-0 flex-1 truncate text-[13px] font-medium">{docView.title}</h2>
			{#if docView.url}<a class="btn btn-ghost btn-sm" href={docView.url} download="document.{docView.type === 'application/pdf' ? 'pdf' : docView.type === 'image/png' ? 'png' : 'jpg'}">Télécharger</a>{/if}
			{#if docView.link}<a class="btn btn-secondary btn-sm" href={docView.link.href} target="_blank" rel="noopener">{docView.link.label}</a>{/if}
			<button type="button" class="btn btn-ghost btn-sm" title={full ? 'Revenir à la fenêtre' : 'Plein écran'} onclick={toggleFull}>{full ? 'Réduire' : 'Agrandir'}</button>
			<button type="button" class="btn btn-ghost btn-sm" aria-label="Fermer" data-autofocus onclick={closeDocView}>✕</button>
		</header>
		<div class="flex min-h-0 flex-1">
		<div class="min-h-0 min-w-0 flex-1">
			{#if docView.busy}
				<p class="meta-xs flex h-full items-center justify-center">Lecture du document…</p>
			{:else if docView.error}
				<p class="meta-xs flex h-full items-center justify-center" style="color: var(--amber);" role="alert">{docView.error}</p>
			{:else if docView.url && docView.type === 'application/pdf' && !native && shownFile()}
				{#key docView.url}<PdfCanvasView file={shownFile()!} onfail={() => (native = true)} />{/key}
			{:else if docView.url && docView.type === 'application/pdf'}
				<iframe src="{docView.url}#navpanes=0&view=FitH" title={docView.title} class="h-full w-full"></iframe>
			{:else if docView.url}
				<img src={docView.url} alt={docView.title} class="h-full w-full object-contain" />
			{/if}
		</div>
		{#if docView.facts.length}
			<aside class="doc-facts w-[280px] flex-none overflow-y-auto border-l p-3 text-[12px]" aria-label="Ce que l’app a lu">
				<p class="meta-xs mb-2">Ce que l’app a lu dans ce document : compare avec le PDF, « ✗ » si une valeur est fausse.</p>
				<dl class="divide-y divide-[var(--border-subtle)]">
					{#each docView.facts as f (f.label)}
						{@const flagged = isFlagged(readFlagsState.list, docView.title, f.label, f.text)}
						<div class="flex items-baseline justify-between gap-2 py-1">
							<dt class="text-secondary">{f.label}</dt>
							<dd class="tabular flex items-baseline gap-1.5 text-right font-medium {flagged ? 'line-through' : ''}" style={flagged ? 'color: var(--amber);' : ''}>
								{f.text}
								<button type="button" class="flag-btn" disabled={flagged} title={flagged ? 'Signalée comme fausse' : 'Valeur fausse : la signaler'} aria-label="Signaler {f.label} comme faux" onclick={() => flagValue(docView.title, f.label, f.text)}>✗</button>
							</dd>
						</div>
					{/each}
				</dl>
			</aside>
		{/if}
		</div>
	</div>
</div>

<style>
	.flag-btn {
		font-size: 11px;
		color: var(--text-secondary);
		opacity: 0.6;
	}
	.flag-btn:hover:not(:disabled) {
		color: var(--amber);
		opacity: 1;
	}
	.doc-facts {
		border-color: var(--hairline);
	}
	.viewer-overlay {
		background-color: rgba(0, 0, 0, 0.55);
	}
</style>
