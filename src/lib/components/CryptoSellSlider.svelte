<script lang="ts">
	import { formatEUR, formatPct } from '$lib/sensitiveFormat';
	import { saleSplit } from '$lib/cryptoInsights';
	import { assetInk } from '$lib/assetColors';

	/**
	 * Sale simulation by position (#401): each track sets the share of a position to sell, the page
	 * turns the total into the tax simulation. A simulation only, nothing goes to Kraken. Each track
	 * fills in the colour of its asset (assetColors.ts), the same as its mark in the positions table.
	 */
	let { positions, parts, onchange, tax, proceeds }: { positions: { symbol: string; eur: number }[]; parts: Record<string, number>; onchange: (next: Record<string, number>) => void; tax: number | null; proceeds: number } = $props();

	const STEP = 5;
	const split = $derived(saleSplit(positions, parts));
	const net = $derived(tax === null ? null : proceeds - tax);
	const touched = $derived(split.total > 0);
	let dragging = false;

	function setFrom(e: PointerEvent, symbol: string, el: HTMLElement) {
		const box = el.getBoundingClientRect();
		const raw = ((e.clientX - box.left) / box.width) * 100;
		onchange({ ...parts, [symbol]: Math.max(0, Math.min(100, Math.round(raw / STEP) * STEP)) });
	}

	function onKey(e: KeyboardEvent, symbol: string) {
		const step = e.key === 'ArrowRight' ? STEP : e.key === 'ArrowLeft' ? -STEP : 0;
		if (step === 0) return;
		e.preventDefault();
		onchange({ ...parts, [symbol]: Math.max(0, Math.min(100, (parts[symbol] ?? 0) + step)) });
	}
</script>

<div class="sell-tracks">
	{#each positions as p (p.symbol)}
		{@const pct = parts[p.symbol] ?? 0}
		<div class="row" style="--ink: {assetInk(p.symbol)};">
			<span class="symbol"><i aria-hidden="true"></i>{p.symbol}</span>
			<div
				class="track"
				role="slider"
				tabindex="0"
				aria-label="Part de {p.symbol} à vendre"
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={pct}
				data-sell-track={p.symbol}
				onpointerdown={(e) => {
					dragging = true;
					e.currentTarget.setPointerCapture(e.pointerId);
					setFrom(e, p.symbol, e.currentTarget);
				}}
				onpointermove={(e) => dragging && setFrom(e, p.symbol, e.currentTarget)}
				onpointerup={() => (dragging = false)}
				onpointercancel={() => (dragging = false)}
				onkeydown={(e) => onKey(e, p.symbol)}
			>
				<i style="width: {pct}%;"></i>
				<b style="left: {pct}%;"></b>
			</div>
			<span class="sold tabular">{pct > 0 ? `${pct} %, ${formatEUR((p.eur * pct) / 100)}` : 'rien'}</span>
		</div>
	{/each}
	{#if touched}
		<div class="result tabular">
			<div class="totals">
				<span>Tu vends <strong data-sell-total>{formatEUR(split.total)}</strong></span>
				{#if net !== null}<span>Il te resterait <strong data-sell-net>{formatEUR(net)}</strong> après impôt</span>{/if}
				<button type="button" class="reset" onclick={() => onchange({})}>Tout remettre</button>
			</div>
			<ul class="after">
				{#each split.rows.filter((r) => r.before >= 1 || r.after >= 1) as r (r.symbol)}
					<li>{r.symbol} {formatPct(r.before, 0)} → <strong>{formatPct(r.after, 0)}</strong></li>
				{/each}
			</ul>
		</div>
	{/if}
</div>

<style>
	.sell-tracks {
		display: grid;
		gap: 4px;
		margin-bottom: 10px;
	}
	.row {
		display: grid;
		grid-template-columns: 60px minmax(0, 1fr) 118px;
		align-items: center;
		gap: 8px;
		font-size: 12px;
	}
	.symbol {
		display: flex;
		min-width: 0;
		align-items: center;
		gap: 6px;
		font-weight: 500;
	}
	.symbol i {
		width: 8px;
		height: 8px;
		flex-shrink: 0;
		background: var(--ink);
		border-radius: 2px;
	}
	.track {
		position: relative;
		height: 26px;
		cursor: ew-resize;
		background: var(--surface-2);
		border-radius: 6px;
		touch-action: none;
	}
	.track:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 1px;
	}
	.track i {
		position: absolute;
		inset: 0 auto 0 0;
		background: color-mix(in srgb, var(--ink) 55%, transparent);
		border-radius: 6px;
	}
	.track b {
		position: absolute;
		top: 3px;
		bottom: 3px;
		width: 4px;
		margin-left: -2px;
		background: var(--text);
		border-radius: 2px;
	}
	.sold {
		text-align: right;
		color: var(--text-2);
	}
	.result {
		margin-top: 6px;
		font-size: 12px;
		color: var(--text-2);
	}
	.result strong {
		font-weight: 500;
		color: var(--text);
	}
	.totals {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 14px;
	}
	.reset {
		min-height: 30px;
		margin-left: auto;
		padding-inline: 12px;
		background: var(--surface-2);
		border-radius: 8px;
	}
	.after {
		display: flex;
		flex-wrap: wrap;
		gap: 2px 12px;
		margin-top: 4px;
	}
</style>
