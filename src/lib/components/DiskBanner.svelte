<script lang="ts">
	import { diskWarning, type DiskSpace } from '$lib/disk';
	import { LOCAL_HEADERS } from '$lib/localApi';

	/**
	 * Banner shown when the disk holding the data is almost full (#285): the database may no longer
	 * save. Checked at start and every 10 minutes; « Masquer » hides it until the next start.
	 */

	const EVERY_MS = 10 * 60_000;
	let space = $state<DiskSpace | null>(null);
	let hidden = $state(false);
	const warning = $derived(space ? diskWarning(space) : null);

	async function check() {
		const res = await fetch('/__data/disk', { headers: LOCAL_HEADERS, cache: 'no-store' }).catch(() => null);
		if (!res?.ok) return;
		const v = (await res.json().catch(() => null)) as DiskSpace | null;
		if (v && typeof v.free === 'number' && typeof v.size === 'number') space = v;
	}

	$effect(() => {
		void check();
		const t = setInterval(() => void check(), EVERY_MS);
		return () => clearInterval(t);
	});
</script>

{#if warning && !hidden}
	<div class="disk-banner mb-3 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-[13px]" role="alert">
		<span class="font-medium">Disque presque plein</span>
		<span class="meta-xs">{warning.freeGb.toLocaleString('fr-FR')} Go libres ({warning.usedPct} % utilisé) : tes données risquent de ne plus s’enregistrer. Libère de la place (caches, téléchargements…).</span>
		<span class="min-w-0 flex-1"></span>
		<button type="button" class="btn btn-ghost btn-sm" onclick={() => void check()}>Revérifier</button>
		<button type="button" class="btn btn-ghost btn-sm" onclick={() => (hidden = true)}>Masquer</button>
	</div>
{/if}

<style>
	.disk-banner {
		border-color: var(--amber);
		background-color: color-mix(in srgb, var(--amber) 10%, var(--surface));
	}
</style>
