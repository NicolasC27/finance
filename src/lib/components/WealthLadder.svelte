<script lang="ts">
	import { formatEUR } from '$lib/sensitiveFormat';
	import type { LadderRung } from '$lib/wealthTimeline';

	/**
	 * When the money can be reached (#398): each rung starts where the previous one stopped, so the
	 * bars climb like a staircase, come back down for what is owed and stop on the net worth.
	 */
	let { rungs, netWorth }: { rungs: LadderRung[]; netWorth: number } = $props();

	const top = $derived(Math.max(1, ...rungs.flatMap((r) => [r.from, r.to])));
	const left = (r: LadderRung) => (Math.min(r.from, r.to) / top) * 100;
	const width = (r: LadderRung) => (Math.abs(r.amount) / top) * 100;
</script>

<h2 class="label-xs mb-3">Quand tu peux y toucher</h2>
<ol class="ladder">
	{#each rungs as rung (rung.id)}
		<li class="rung" title={rung.hint}>
			<span class="name">{rung.label}</span>
			<span class="track"><i class="bar {rung.tone}" style="left: {left(rung)}%; width: {width(rung)}%;"></i></span>
			<span class="amount tabular" class:is-debt={rung.tone === 'debt'}>{rung.amount < 0 ? '−' : ''}{formatEUR(Math.abs(rung.amount))}</span>
		</li>
	{/each}
	<li class="rung total">
		<span class="name">Patrimoine net</span>
		<span class="track"><i class="bar sum" style="left: 0; width: {(Math.max(0, netWorth) / top) * 100}%;"></i></span>
		<span class="amount tabular">{formatEUR(netWorth)}</span>
	</li>
</ol>

<style>
	.ladder {
		display: grid;
		gap: 3px;
	}
	.rung {
		display: grid;
		grid-template-columns: 92px minmax(0, 1fr) 92px;
		align-items: center;
		gap: 8px;
		min-height: 24px;
		font-size: 12px;
	}
	.name {
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		color: var(--text-2);
	}
	.track {
		position: relative;
		display: block;
		height: 16px;
	}
	.bar {
		position: absolute;
		top: 0;
		bottom: 0;
		min-width: 2px;
		border-radius: 3px;
	}
	.bar.now {
		background: var(--accent);
	}
	.bar.soon {
		background: color-mix(in oklab, var(--accent) 60%, var(--surface));
	}
	.bar.locked {
		background: repeating-linear-gradient(135deg, color-mix(in oklab, var(--accent) 45%, var(--surface)) 0 3px, color-mix(in oklab, var(--accent) 22%, var(--surface)) 3px 6px);
	}
	.bar.debt {
		background: repeating-linear-gradient(135deg, color-mix(in oklab, var(--amber) 70%, var(--surface)) 0 3px, color-mix(in oklab, var(--amber) 30%, var(--surface)) 3px 6px);
	}
	.bar.sum {
		background: var(--text);
	}
	.amount {
		text-align: right;
		white-space: nowrap;
		color: var(--text);
	}
	.amount.is-debt {
		color: var(--amber);
	}
	.total {
		margin-top: 4px;
		padding-top: 7px;
		border-top: 1px solid var(--border-subtle);
	}
	.total .name,
	.total .amount {
		font-weight: 600;
		color: var(--text);
	}
</style>
