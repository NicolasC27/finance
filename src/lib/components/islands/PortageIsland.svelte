<script lang="ts">
	import { getTaxAlerts, portageState } from '$lib/portage.svelte';
	import { netSalary, reserveTotal } from '$lib/portage';
	import { formatMonth, sensitiveEUR } from '$lib/format';
	import type { IslandProps } from '$lib/mapCanvas';

	/** « Portage »: the last net salary, the reserve on the activity account and the tax alert; the salary alone when summarised. */
	let { detailed }: IslandProps = $props();

	const data = $derived(portageState.data);
	const reserve = $derived(reserveTotal(data.compte));
	/** Newest month with a known net salary, from the activity statement and the payslips. */
	const latest = $derived.by(() => {
		const months = [...new Set([...(data.compte?.mois.map((m) => m.mois) ?? []), ...data.paies.map((p) => p.mois)])].sort().reverse();
		for (const m of months) {
			const net = netSalary(data.compte?.mois.find((x) => x.mois === m), data.paies.find((p) => p.mois === m));
			if (net !== undefined) return { month: m, net };
		}
		return null;
	});
	const alert = $derived(getTaxAlerts().some((a) => a.niveau === 'alerte'));
</script>

{#if detailed}
	<div class="isl-figures">
		<div><p class="label-xs">Net {latest ? formatMonth(latest.month).toLowerCase() : ''}</p><p class="amount-md tabular">{latest ? sensitiveEUR(latest.net) : '—'}</p></div>
		<div><p class="label-xs">Réserve</p><p class="tabular font-medium">{sensitiveEUR(reserve.total)}</p>{#if reserve.provision > 0}<p class="meta-xs">dont {sensitiveEUR(reserve.provision)} d’impôt</p>{/if}</div>
	</div>
	{#if alert}<span class="chip chip-amber mt-2">Prélèvement à la source à revoir</span>{/if}
{:else}
	<p class="big tabular">{latest ? sensitiveEUR(latest.net) : '—'}</p>
	<p class="big-sub" style={alert ? 'color: var(--amber);' : ''}>{alert ? 'impôt à revoir' : latest ? `net ${formatMonth(latest.month).toLowerCase()}` : 'pas de paie'}</p>
{/if}
