<script lang="ts">
	import { onMount } from 'svelte';
	import { REQUEST_LAST_DAY, requestStage } from '$lib/cultureRequest';
	import { cultureRequest, loadCultureFormStatus, prepareCultureForm } from '$lib/cultureRequest.svelte';
	import { isModuleActive } from '$lib/modules.svelte';
	import { navigate } from '$lib/router.svelte';
	import { todayIso } from '$lib/rangeCalendar';
	import { formatEUR, formatMonth } from '$lib/sensitiveFormat';

	/**
	 * Home entry of the culture voucher request (#396): from the 5th to the 15th, the same request as
	 * last time is one click away; the mail opens ready on the Benefits page, where a second click sends it.
	 */
	const today = todayIso();
	const due = $derived(isModuleActive('portage') && cultureRequest.available && requestStage(today, cultureRequest.last) === 'open');
	const last = $derived(cultureRequest.last?.amount ?? null);
	const lastMonth = $derived(cultureRequest.last ? formatMonth(cultureRequest.last.month).replace(/ \d{4}$/, '').toLowerCase() : '');

	onMount(() => void loadCultureFormStatus());

	function open() {
		if (last !== null) void prepareCultureForm(last);
		navigate('/avantages');
	}
</script>

{#if due}
	<button type="button" class="chip chip-accent cursor-pointer" title="Ouvre le mail prêt, rien ne part sans ton clic" onclick={open} data-culture-pill>
		{last !== null ? `Chèques : même demande qu’en ${lastMonth}, ${formatEUR(last)} ?` : `Chèques culture à demander avant le ${REQUEST_LAST_DAY}`}
	</button>
{/if}
