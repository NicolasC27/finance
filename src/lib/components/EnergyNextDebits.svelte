<script lang="ts">
	import { formatEUR } from '$lib/sensitiveFormat';
	import type { ExpectedDebit } from '$lib/nextDebits';

	/**
	 * The next expected energy debit under a « Prochain prélèvement » label (« élec. 61,50 € · 9 nov. »), several
	 * when they fall on the same day; settlements left out (their tile beside says them), `alert`
	 * ones in amber, « ≈ » when reckoned from the readings.
	 */
	let { debits }: { debits: (ExpectedDebit & { detail?: string; alert?: boolean })[] } = $props();

	const short = (iso: string) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));
	const what = (d: ExpectedDebit) => `${d.energy === 'gas' ? 'gaz' : 'élec.'} ${d.estimate ? '≈ ' : ''}${formatEUR(Math.abs(d.amount))}`;

	const written = $derived(debits.filter((d) => d.kind !== 'settlement'));
	const first = $derived(written.length ? written.filter((d) => d.date === written[0]!.date) : []);
</script>

{#if first.length}
	<div class="min-w-0" title={first.map((d) => `${what(d)} · ${short(d.date)}${d.detail ? ` — ${d.detail}` : ''}`).join(' ; ')}>
		<p class="meta-xs">Prochain prélèvement</p>
		<p class="tabular truncate">
			<b class="font-medium" style={first.some((d) => d.alert) ? 'color: var(--amber);' : ''}>{first.map(what).join(' + ')}</b>
			<span class="text-secondary">· {short(first[0]!.date)}</span>
		</p>
	</div>
{/if}
