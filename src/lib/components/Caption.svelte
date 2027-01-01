<script lang="ts">
	/**
	 * Written caption of the « Magazine » design (#229): one sentence under a chart or a figure,
	 * composed by captions.ts from the numbers the page shows. Rendered on every design but shown by
	 * magazine.css only, so the other looks keep their density.
	 */
	let { text, variant = 'caption' }: { text: string | null; variant?: 'caption' | 'lede' | 'quote' } = $props();
</script>

{#if text}
	<p class="mag-caption {variant === 'quote' ? 'mag-quote serif' : variant === 'lede' ? 'mag-lede' : ''}" aria-live="off">{text}</p>
{/if}
