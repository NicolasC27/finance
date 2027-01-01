<script lang="ts">
	import HeadingMark from '$lib/components/HeadingMark.svelte';
	import { formatEURCompact as formatEUR, formatMonth, formatPct } from '$lib/sensitiveFormat';
	import { householdText, settlementText, YEAR_TOLERANCE, type PortageTaxProvision, type PortageYearTax } from '$lib/portage';
	import { setTaxSettings } from '$lib/incomeTax.svelte';

	/**
	 * The withholding year in one tile: what is left to pay (or refunded) and when, the tax against
	 * what is withheld (so far, still to come at the current rate, left to pay), the withheld rate
	 * and the rate that clears the year. The income the estimate counts, the average rate the
	 * provision aims at and the provisions month by month live in the tooltips; months without a
	 * payslip are « estimé ». One alert at a time: what is left to pay stays in ink (hatched, still
	 * to come) until `due`, and the rate to ask for takes the alert colour only when `act`.
	 */
	let {
		year,
		rate,
		provisions,
		target,
		change,
		due = false,
		act = false
	}: {
		year: PortageYearTax;
		/** Rate of the last payslip. */
		rate: number;
		/** The year's provisions in the budget (empty when switched off). */
		provisions: PortageTaxProvision[];
		/** Average rate the provision aims at, when known. */
		target: number | undefined;
		/** Rate change of the last payslip, when there was one. */
		change: { from: number; to: number; month: string } | null;
		/** The balance is being collected now (September to December of the next year). */
		due?: boolean;
		/** Changing the withholding rate is the page's one thing to do now. */
		act?: boolean;
	} = $props();

	const withheld = $derived(year.withheldSoFar + year.withheldToCome);
	const toPay = $derived(Math.max(0, year.balance));
	const span = $derived(Math.max(year.tax, withheld, 1));
	const taxAt = $derived(Math.min(100, (year.tax / span) * 100));
	const projectedBase = $derived(year.projectedMonths > 0 ? year.income.projected / year.projectedMonths : 0);
	const monthlyChange = $derived(year.rateToAvoid !== null && projectedBase > 0 ? Math.round(((year.rateToAvoid - rate) / 100) * projectedBase) : 0);
	const provisioned = $derived(provisions.reduce((s, p) => s + p.montant, 0));
	const status = $derived(year.balance > YEAR_TOLERANCE ? 'pay' : year.balance < -YEAR_TOLERANCE ? 'refund' : 'match');
	const months = (n: number) => `${n} mois`;

	const incomeTitle = $derived.by(() => {
		const parts = [
			[year.income.before, 'salaire avant le portage'],
			[year.income.benefits, 'chômage'],
			[year.income.portage, 'portage, fiches de paie'],
			[year.income.estimated, `portage estimé (${months(year.estimatedMonths)} sans fiche de paie)`],
			[year.income.projected, `portage projeté (${months(year.projectedMonths)})`],
			[year.income.partner, 'salaire du conjoint'],
			[year.income.other, 'autres revenus']
		] as const;
		const total = parts.reduce((s, [v]) => s + v, 0);
		return [
			`Impôt ${year.household.couple ? 'du foyer ' : ''}estimé ≈ ${formatEUR(year.tax)} — détail sur la page Impôt`,
			`Revenu imposable ${formatEUR(total)} · foyer ${householdText(year.household)}`,
			...parts.filter(([v]) => v > 0).map(([v, label]) => `${label} ${formatEUR(v)}`),
			year.otherTax > 0 ? `Dont ≈ ${formatEUR(year.otherTax)} d’impôt sur tes autres revenus, hors provision` : '',
			year.stoppedAt ? `Pas de fiche de paie après ${formatMonth(year.stoppedAt).toLowerCase()} : l’estimation s’arrête là` : '',
			year.exactRules ? '' : `Barème ${year.year} pas encore dans l’app : estimation sur le plus proche`
		]
			.filter(Boolean)
			.join('\n');
	});
	const withheldTitle = $derived(`Déjà prélevé · ${formatEUR(year.withheldSoFar)}${year.withheldEstimated > 0 ? `\nDont ${formatEUR(year.withheldEstimated)} estimé (${months(year.estimatedMonths)} sans fiche de paie)` : ''}`);
	const toComeTitle = $derived(`À venir d’ici décembre · ${formatEUR(year.withheldToCome)}\nAu taux de ${formatPct(rate, 1)}${change ? ` (${formatPct(change.from, 1)} avant ${formatMonth(change.month).toLowerCase()})` : ''}`);
	const rateTitle = $derived(
		[
			`Taux prélevé ${formatPct(rate, 1)}${year.rateToAvoid !== null ? ` → ${formatPct(year.rateToAvoid, 1)} pour solder l’année` : ''}`,
			monthlyChange !== 0 ? `Soit ${monthlyChange > 0 ? '+' : '−'}${formatEUR(Math.abs(monthlyChange))} prélevés par mois sur les ${months(year.projectedMonths)} restants` : '',
			change ? `Taux passé de ${formatPct(change.from, 1)} à ${formatPct(change.to, 1)} en ${formatMonth(change.month).toLowerCase()}` : '',
			target !== undefined ? `Moyenne visée par la provision : ${formatPct(target, 1)}` : '',
			'À changer sur impots.gouv.fr'
		]
			.filter(Boolean)
			.join('\n')
	);
	const provisionTitle = $derived(['Mis de côté dans ton budget (dépense « Impôts »)', ...provisions.map((p) => `${formatMonth(p.mois)} ${formatEUR(p.montant)}`)].join('\n'));
</script>

<div class="tax">
	<a href="/impot" class="label-xs label-marked tax-link" title={incomeTitle} onclick={() => setTaxSettings({ year: year.year })}><HeadingMark kind="impot" />Impôt {year.year}</a>
	<p class="tax-head">
		<span class="font-medium" class:is-pay={status === 'pay' && due}>
			{#if status === 'pay'}≈ {formatEUR(year.balance)} à payer {settlementText(year)}
			{:else if status === 'refund'}≈ {formatEUR(-year.balance)} remboursés {settlementText(year)}
			{:else}Ton taux colle à l’année{/if}
		</span>
		{#if provisioned > 0}<span class="meta-xs tabular" title={provisionTitle}>{formatEUR(provisioned)} mis de côté</span>{/if}
	</p>

	<div class="tax-bar" aria-hidden="true">
		{#if year.withheldSoFar > 0}<i class="tax-seg is-withheld" style="flex-grow: {year.withheldSoFar};" title={withheldTitle}></i>{/if}
		{#if year.withheldToCome > 0}<i class="tax-seg is-tocome" style="flex-grow: {year.withheldToCome};" title={toComeTitle}></i>{/if}
		{#if toPay > 0}<i class="tax-seg is-topay" class:is-due={due} style="flex-grow: {toPay};" title="Reste à payer {settlementText(year)} · {formatEUR(toPay)}"></i>{/if}
		{#if year.balance < 0}<b class="tax-mark" style="left: {taxAt}%;" title="Impôt estimé · {formatEUR(year.tax)}"></b>{/if}
	</div>
	<ul class="tax-key" aria-label="Impôt de l’année {year.year} et prélèvements">
		<li title={withheldTitle}><i class="tax-swatch is-withheld" aria-hidden="true"></i>prélevé <span class="tabular text-[var(--text)]">{formatEUR(year.withheldSoFar)}</span>{#if year.withheldEstimated > 0}<span class="tax-est">estimé</span>{/if}</li>
		{#if year.withheldToCome > 0}<li title={toComeTitle}><i class="tax-swatch is-tocome" aria-hidden="true"></i>à venir <span class="tabular text-[var(--text)]">{formatEUR(year.withheldToCome)}</span></li>{/if}
		{#if toPay > 0}<li title="Reste à payer {settlementText(year)}"><i class="tax-swatch is-topay" class:is-due={due} aria-hidden="true"></i>reste <span class="tabular text-[var(--text)]">≈ {formatEUR(toPay)}</span></li>
		{:else if year.balance < 0}<li title="Impôt estimé · {formatEUR(year.tax)}"><b class="tax-swatch is-mark" aria-hidden="true"></b>impôt <span class="tabular text-[var(--text)]">≈ {formatEUR(year.tax)}</span></li>{/if}
	</ul>

	<p class="tax-rate tabular" title={rateTitle}>
		<span class="meta-xs">taux</span> <b>{formatPct(rate, 1)}</b>
		{#if year.projectedMonths > 0 && year.rateToAvoid !== null && Math.abs(year.balance) > YEAR_TOLERANCE}
			<span class="meta-xs">→</span> <b class:is-pay={status === 'pay' && act}>{formatPct(year.rateToAvoid, 1)}</b> <span class="meta-xs">pour solder {year.year}</span>
		{/if}
	</p>
</div>

<style>
	.tax-link:hover {
		color: var(--text);
		text-decoration: underline;
	}
	.tax-head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.25rem 0.75rem;
		margin-top: 0.5rem;
		font-size: 13px;
	}
	.is-pay {
		color: var(--amber);
	}
	.tax-bar {
		position: relative;
		display: flex;
		gap: 2px;
		height: 10px;
		margin-top: 0.5rem;
		border-radius: 3px;
	}
	.tax-seg {
		display: block;
		flex-basis: 0;
		min-width: 2px;
		border-radius: 2px;
	}
	.tax-key {
		display: flex;
		flex-wrap: wrap;
		gap: 0.2rem 0.875rem;
		margin-top: 0.35rem;
		color: var(--text-2);
		font-size: 11.5px;
	}
	.tax-key li {
		display: inline-flex;
		align-items: center;
		gap: 5px;
	}
	.tax-est {
		padding: 0 4px;
		border-radius: 3px;
		background: var(--surface-2);
		font-size: 10px;
	}
	.tax-swatch {
		display: inline-block;
		width: 9px;
		height: 9px;
		border-radius: 2px;
	}
	.tax-mark {
		position: absolute;
		top: -3px;
		bottom: -3px;
		width: 2px;
		margin-left: -1px;
		background: var(--text);
	}
	.tax-swatch.is-mark {
		width: 2px;
		height: 11px;
		border-radius: 0;
		background: var(--text);
	}
	.tax-rate {
		margin-top: 0.5rem;
		font-size: 12px;
	}
	.tax-rate b {
		font-weight: 600;
	}
	.is-withheld {
		background: var(--accent);
	}
	.is-tocome {
		background: repeating-linear-gradient(45deg, var(--accent) 0 2px, var(--accent-soft) 2px 6px);
	}
	/* Left to pay next year: still to come, so hatched, in ink; the alert colour only once it is being collected */
	.is-topay {
		background: repeating-linear-gradient(45deg, color-mix(in srgb, var(--text) 62%, transparent) 0 2px, color-mix(in srgb, var(--text) 14%, transparent) 2px 6px);
	}
	.is-topay.is-due {
		background: var(--amber);
	}
</style>
