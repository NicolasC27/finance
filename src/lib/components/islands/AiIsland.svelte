<script lang="ts">
	import { aiState } from '$lib/ai.svelte';
	import { plural } from '$lib/islands.svelte';
	import { formatDate } from '$lib/format';
	import type { IslandProps } from '$lib/mapCanvas';

	/** « Analyse IA »: the last report, the report count and the relay status; the count alone when summarised. */
	let { detailed }: IslandProps = $props();

	const reports = $derived(aiState.reports);
	const last = $derived(reports[reports.length - 1] ?? null);
	const pending = $derived(aiState.messages.reduce((n, m) => n + (m.actions?.filter((a) => a.state === 'pending').length ?? 0), 0));
	const status = $derived(aiState.connection === 'ok' ? 'Relais connecté' : aiState.connection === 'offline' ? 'Relais hors ligne' : aiState.connection === 'bad-token' ? 'Jeton refusé' : 'Relais inconnu');
</script>

{#if detailed}
	<div class="isl-split">
		<div class="min-w-0">
			<p class="label-xs">Dernier rapport</p>
			{#if last}
				<p class="truncate font-medium">{last.title}</p>
				<p class="meta-xs">{formatDate(last.createdAt.slice(0, 10))}</p>
			{:else}
				<p class="meta-xs">Aucun rapport pour l’instant.</p>
			{/if}
		</div>
		<div class="isl-figures">
			<div><p class="label-xs">Rapports</p><p class="tabular font-medium">{reports.length}</p></div>
			<div><p class="label-xs">À confirmer</p><p class="tabular font-medium" style={pending > 0 ? 'color: var(--amber);' : ''}>{pending}</p></div>
			<div><p class="label-xs">Relais</p><p class="meta-xs" style={aiState.connection === 'ok' ? 'color: var(--accent);' : ''}>{status}</p></div>
		</div>
	</div>
{:else}
	<p class="big">{reports.length}</p>
	<p class="big-sub">{pending > 0 ? `${plural(pending, 'action')} à confirmer` : reports.length > 1 ? 'rapports' : 'rapport'}</p>
{/if}
