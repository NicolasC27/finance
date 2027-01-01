<script lang="ts">
	import { formatEUR, sensitiveEUR } from '$lib/format';
	import { anySensitive, dayPosition, debitsByDay, type BeforePay, type PayDebit } from '$lib/payday';
	import { navigate } from '$lib/router.svelte';

	/**
	 * « Avant la paie »: one bar from today to the next expected pay. The left end is the current
	 * balance, each day with scheduled debits is a notch (taller for a larger amount, its list in the
	 * tooltip), the right end says what the balance keeps on the pay day. A late debit sits at the left
	 * end, « en retard » in its tooltip. A click opens the schedule.
	 */
	let { plan }: { plan: BeforePay } = $props();

	const shortDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
	const eur = (n: number, sensitive: boolean) => (sensitive ? sensitiveEUR(n) : formatEUR(n));
	const line = (d: PayDebit) => `${d.label} ${eur(d.amount, !!d.sensitive)}${d.late ? ', en retard' : ''}`;

	const days = $derived(debitsByDay(plan.debits));
	const biggest = $derived(Math.max(1, ...days.map((d) => d.total)));
	const short = $derived(plan.left < 0);

	const notchTitle = (day: (typeof days)[number]) =>
		day.debits.length === 1 ? `${shortDate(day.date)} · ${line(day.debits[0]!)}` : `${shortDate(day.date)} · ${day.debits.length} prélèvements, ${eur(day.total, anySensitive(day.debits))}\n${day.debits.map(line).join(' · ')}`;

	const barTitle = $derived(
		[
			`${plan.debits.length} prélèvement${plan.debits.length > 1 ? 's' : ''} d'ici le ${shortDate(plan.pay.date)} : ${eur(plan.total, anySensitive(plan.debits))}`,
			...plan.debits.map((d) => `${shortDate(d.date)} · ${line(d)}`),
			plan.doubtful.length ? `Non comptés, date incertaine : ${plan.doubtful.map(line).join(' · ')}` : '',
			'Solde des comptes courants moins les prélèvements prévus ; courses et dépenses du quotidien en plus.'
		]
			.filter(Boolean)
			.join('\n')
	);
	const payTitle = $derived(`Paie attendue le ${shortDate(plan.pay.date)}\n${plan.pay.label}, ≈ ${sensitiveEUR(plan.pay.amount)} d'habitude`);
</script>

<div class="flex flex-wrap items-center gap-x-3 gap-y-1">
	<span class="meta-xs tabular shrink-0" title="Solde actuel des comptes courants">{sensitiveEUR(plan.balance)}</span>
	<button type="button" class="track min-w-32 flex-1 cursor-pointer" title={barTitle} aria-label="Avant la paie : {plan.debits.length} prélèvements, voir l'échéancier" onclick={() => navigate('/echeancier')}>
		<span class="rail"></span>
		<span class="end end-today"></span>
		{#each days as day (day.date)}
			<span class="notch" style="left: calc(8px + (100% - 16px) * {dayPosition(plan, day.date)}); height: {Math.round(6 + 10 * Math.sqrt(day.total / biggest))}px;" title={notchTitle(day)}></span>
		{/each}
		<span class="end end-pay" title={payTitle}></span>
	</button>
	<span class="meta-xs shrink-0 whitespace-nowrap" style={short ? 'color: var(--amber);' : ''}>
		{short ? 'il manquera' : 'il restera'} ≈ <span class="tabular font-semibold" style="color: {short ? 'var(--amber)' : 'var(--text)'};">{sensitiveEUR(Math.abs(plan.left))}</span> le jour de la paie
	</span>
</div>

<style>
	.track {
		position: relative;
		height: 22px;
		display: block;
	}

	.rail {
		position: absolute;
		left: 0;
		right: 0;
		top: 50%;
		height: 4px;
		margin-top: -2px;
		border-radius: 9999px;
		background-color: var(--surface-hover);
	}

	.track:hover .rail {
		background-color: color-mix(in srgb, var(--accent) 18%, var(--surface-hover));
	}

	.notch {
		position: absolute;
		top: 50%;
		width: 3px;
		border-radius: 2px;
		transform: translate(-50%, -50%);
		background-color: var(--debit);
	}

	.end {
		position: absolute;
		top: 50%;
		width: 9px;
		height: 9px;
		border-radius: 9999px;
		transform: translate(-50%, -50%);
	}

	.end-today {
		left: 0;
		transform: translate(0, -50%);
		background-color: var(--text-2);
	}

	.end-pay {
		left: 100%;
		transform: translate(-100%, -50%);
		background-color: var(--accent);
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 22%, transparent);
	}
</style>
