<script lang="ts">
	import { monthKeysState } from '$lib/monthKeys.svelte';
	import { keyLabel } from '$lib/monthKeys';
	import { formatDate, formatDateShort, formatEUR, formatMonth, formatPct } from '$lib/sensitiveFormat';
	import { invoiceFlow } from '$lib/portageFlow';
	import { endOfMonth, netSalary, shiftPortageMonth, type ActivityMonth, type ActivityStatement, type Payslip, type reserveTotal } from '$lib/portage';
	import type { CycleStation, NextTransfer, PortageCycle, PortageTodo, TodoAction } from '$lib/portageCycle';

	/**
	 * Header tile of the portage page. Three figures: the last net salary (the expenses it pays back
	 * left out), the reserve on the activity account, the next transfer. Beside them, up to three
	 * things to do. Under them, « le cycle du mois »: days worked → invoice paid → payslip → transfer
	 * → expense report paid back, a dot each (done, waiting, to do; a « to do » acts). Last, where the
	 * month's invoice went, in four groups. Every detail lives in the tooltips.
	 */
	let {
		statement,
		row,
		reserve,
		next,
		todos,
		cycle,
		months,
		onMonth,
		onAction,
		show
	}: {
		statement: ActivityStatement | undefined;
		/** The newest month with a known net: its statement line and payslip when they exist. */
		row: { mois: string; a?: ActivityMonth; p?: Payslip };
		reserve: ReturnType<typeof reserveTotal>;
		next: NextTransfer | null;
		todos: PortageTodo[];
		cycle: PortageCycle | null;
		/** Months the cycle can show, oldest first. */
		months: string[];
		onMonth: (month: string) => void;
		onAction: (action: TodoAction) => void;
		show: (id: string) => boolean;
	} = $props();

	const flow = $derived(invoiceFlow(row.a, row.p));
	const net = $derived(netSalary(row.a, row.p) ?? 0);
	const paid = $derived(row.p?.netPaye ?? row.a?.netApresImpot ?? 0);
	const refunded = $derived(Math.abs(row.p ? row.p.rembFrais : (row.a?.rembFrais ?? 0)));
	const monthLower = (m: string) => formatMonth(m).replace(/ \d{4}$/, '').toLowerCase();
	const ofMonth = (m: string) => (/^[aeiouyéèêâh]/.test(monthLower(m)) ? `d’${monthLower(m)}` : `de ${monthLower(m)}`);
	const short = (iso: string) => formatDateShort(iso);

	const netTitle = $derived(
		[
			`Virement ${formatEUR(paid)}${row.p?.datePaiement ? ` le ${short(row.p.datePaiement)}` : ''}${refunded ? `, dont ${formatEUR(refunded)} de frais remboursés` : ''}`,
			row.a?.jours ? `${row.a.jours} jour${row.a.jours > 1 ? 's' : ''} facturé${row.a.jours > 1 ? 's' : ''} ${ofMonth(row.mois)}` : '',
			[statement?.client ? `${statement.client}${statement.clientFinal ? ` → ${statement.clientFinal}` : ''}` : '', row.p?.emploi ?? ''].filter(Boolean).join(' · '),
			[statement?.tjm ? `TJM ${formatEUR(statement.tjm)}` : '', statement?.fraisGestionPct ? `${formatPct(statement.fraisGestionPct, 0)} de frais de gestion` : '', statement?.dateEntree ? `depuis le ${formatDate(statement.dateEntree)}` : ''].filter(Boolean).join(' · ')
		]
			.filter(Boolean)
			.join('\n')
	);

	const reserveTitle = $derived(
		[
			`Réserve ${formatEUR(reserve.reserve)}${reserve.provision ? ` + provision ${formatEUR(reserve.provision)}` : ''}`,
			`Mises de côté sur ton compte d’activité${statement?.dateEntree ? ` depuis le ${formatDate(statement.dateEntree)}` : ''} : à toi, récupérables sur demande ou en fin de contrat`,
			statement?.attenteClient ? `Factures client pas encore payées au ${short(endOfMonth(statement.periode))} : ${formatEUR(statement.attenteClient)}${statement.delaiPaiement ? ` (paiement à ${statement.delaiPaiement})` : ''}, déjà comptées dans tes salaires` : ''
		]
			.filter(Boolean)
			.join('\n')
	);

	const nextTitle = $derived.by(() => {
		if (!next) return '';
		return [
			`Salaire ${ofMonth(next.month)}${next.amount !== undefined ? ` : ${formatEUR(next.amount)}` : ''}${next.frais > 0 ? `, ${next.amount !== undefined ? 'dont' : 'avec'} ${formatEUR(next.frais)} de frais remboursés` : ''}`,
			next.amount === undefined ? 'Montant connu à la fiche de paie' : '',
			next.estimated ? 'Date estimée : même jour de versement que la dernière fiche de paie' : '',
			next.late ? 'Date passée : pas encore sur ton relevé bancaire' : ''
		]
			.filter(Boolean)
			.join('\n');
	});

	const STATION_LABELS: Record<CycleStation['id'], string> = {
		jours: 'Jours travaillés',
		paie: 'Fiche de paie',
		virement: 'Virement reçu',
		frais: 'Frais remboursés'
	};

	function stationTitle(s: CycleStation, month: string): string {
		const asOf = s.asOf ? `relevé au ${short(s.asOf)}` : '';
		const when = (d?: string) => (d ? `${s.estimated ? 'vers le' : 'le'} ${short(d)}` : '');
		const lines: Record<CycleStation['id'], () => string[]> = {
			jours: () =>
				s.status === 'done'
					? [[s.days !== undefined ? `${s.days} jour${s.days > 1 ? 's' : ''} travaillés` : 'Jours travaillés', s.amount ? `chiffre d’affaires ${formatEUR(s.amount)}` : ''].filter(Boolean).join(' · ')]
					: s.status === 'todo'
						? [`Compte d’activité ${ofMonth(month)} à importer`]
						: [s.running ? 'Mois en cours' : `Connu au compte d’activité, ${when(s.date)}`],
			paie: () => (s.status === 'done' ? [`Salaire net ${formatEUR(s.amount ?? 0)}${s.date ? ` · versé le ${short(s.date)}` : ''}`] : s.status === 'todo' ? [`Fiche de paie ${ofMonth(month)} à importer`] : [`Fiche de paie attendue ${when(s.date)}`]),
			virement: () => (s.status === 'done' ? [`Virement de ${formatEUR(s.amount ?? 0)} reçu le ${short(s.date ?? '')}`] : [`Virement ${s.amount !== undefined ? `de ${formatEUR(s.amount)} ` : ''}attendu ${when(s.date)}`, asOf ? `Pas sur le ${asOf}` : '']),
			frais: () =>
				s.status === 'none'
					? [`Pas de note de frais ${ofMonth(month)}`]
					: s.status === 'todo'
						? [`${s.count} achat${(s.count ?? 0) > 1 ? 's' : ''} à confirmer sur la note de frais`, `Note de frais de ${formatEUR(s.amount ?? 0)}`]
						: s.status === 'done'
							? [`Frais de ${formatEUR(s.amount ?? 0)} remboursés le ${short(s.date ?? '')}`]
							: [`Frais de ${formatEUR(s.amount ?? 0)} remboursés avec le salaire ${ofMonth(shiftPortageMonth(month, 1))}`, when(s.date) ? `Attendu ${when(s.date)}` : '']
		};
		return lines[s.id]().filter(Boolean).join('\n');
	}

	function stationAction(s: CycleStation): TodoAction | null {
		if (s.status !== 'todo') return null;
		if (s.id === 'frais' && s.numero) return { kind: 'note', numero: s.numero };
		return s.id === 'jours' || s.id === 'paie' ? { kind: 'import' } : null;
	}

	function todoText(t: PortageTodo): string {
		if (t.kind === 'import') return `Importer les PDF ${ofMonth(t.month)}`;
		if (t.kind === 'confirm') return t.toConfirm ? `Confirmer ${t.toConfirm} achat${t.toConfirm > 1 ? 's' : ''} · ${monthLower(t.month)}` : `${t.missing} achat${(t.missing ?? 0) > 1 ? 's' : ''} introuvable${(t.missing ?? 0) > 1 ? 's' : ''} · ${monthLower(t.month)}`;
		return `Virement ${ofMonth(t.month)} pas reçu`;
	}

	function todoTitle(t: PortageTodo): string {
		if (t.kind === 'import') return [t.payslip ? 'fiche de paie' : '', t.statement ? 'compte d’activité' : ''].filter(Boolean).join(' et ').replace(/^./, (c) => c.toUpperCase()) + ` ${ofMonth(t.month)}\nDépose les PDF sur la page`;
		if (t.kind === 'confirm') return `Note de frais ${ofMonth(t.month)}${t.missing && t.toConfirm ? `\nDont ${t.missing} achat${t.missing > 1 ? 's' : ''} introuvable${t.missing > 1 ? 's' : ''}` : ''}`;
		return `Attendu le ${short(t.date ?? '')}\nRelevé bancaire au ${short(t.asOf ?? '')}`;
	}

	const monthAt = $derived(cycle ? months.indexOf(cycle.month) : -1);

	function groupTitle(g: NonNullable<typeof flow>['groups'][number]): string {
		return [`${g.label} · ${formatEUR(g.amount)} · ${formatPct(g.percent, 0)}`, ...g.parts.map((x) => `${x.label} ${formatEUR(x.amount)}${x.id === 'cheques' ? ' (coût)' : ''}${x.id === 'impot' && row.p?.pas ? ` · taux ${formatPct(row.p.pas.taux, 1)}` : ''}`)].join('\n');
	}
</script>

<section class="card portage-hero" aria-label="Le portage en un coup d’œil">
	<div class="hero-top">
		<dl class="hero-figures">
			<div class="min-w-0" title={netTitle}>
				<dt class="sr-only">Salaire net</dt>
				<dd class="display-amount">{formatEUR(net)}</dd>
				<dd class="mt-1 text-[12px]"><span class="font-medium">salaire net · {monthLower(row.mois)}</span>{#if flow}<span class="meta-xs ml-1.5 whitespace-nowrap">{formatPct(flow.netShare * 100, 0)} du CA</span>{/if}</dd>
			</div>
			{#if reserve.total}
				<div class="hero-kpi" title={reserveTitle}>
					<dt class="meta-xs">Réserve</dt>
					<dd class="amount-md mt-1">{formatEUR(reserve.total)}</dd>
					{#if reserve.asOf}<dd class="meta-xs mt-1">au {short(reserve.asOf)}</dd>{/if}
				</div>
			{/if}
			{#if next}
				<div class="hero-kpi" title={nextTitle}>
					<dt class="meta-xs">Prochain virement</dt>
					{#if next.amount !== undefined}
						<dd class="amount-md mt-1">{formatEUR(next.amount)}</dd>
						<dd class="meta-xs mt-1" class:is-late={next.late}>{next.estimated ? 'vers le' : 'le'} {short(next.date)}</dd>
					{:else}
						<dd class="amount-md mt-1">≈ {short(next.date)}</dd>
						<dd class="meta-xs mt-1" class:is-late={next.late}>salaire {ofMonth(next.month)}{next.frais > 0 ? ` + ${formatEUR(next.frais)}` : ''}</dd>
					{/if}
				</div>
			{/if}
		</dl>
		{#if todos.length}
			<ul class="hero-todos" aria-label="À faire">
				{#each todos as t (t.id)}
					<li>
						{#if t.action}
							{@const action = t.action}
							<button type="button" class="hero-todo" title={todoTitle(t)} onclick={() => onAction(action)}><i aria-hidden="true"></i>{todoText(t)}</button>
						{:else}
							<span class="hero-todo" title={todoTitle(t)}><i aria-hidden="true"></i>{todoText(t)}</span>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</div>

	{#if show('cycle') && cycle}
		<!-- Le cycle du mois: four stations, the line between two done stations in the accent -->
		<div class="cycle">
			<div class="cycle-month">
				<button type="button" class="cycle-arrow" aria-label="Mois précédent" title="Mois précédent ({keyLabel(monthKeysState.keys.prev)})" disabled={monthAt <= 0} onclick={() => onMonth(months[monthAt - 1]!)}>‹</button>
				<span class="tabular">{monthLower(cycle.month)}</span>
				<button type="button" class="cycle-arrow" aria-label="Mois suivant" title="Mois suivant ({keyLabel(monthKeysState.keys.next)})" disabled={monthAt < 0 || monthAt >= months.length - 1} onclick={() => onMonth(months[monthAt + 1]!)}>›</button>
			</div>
			<ol class="cycle-line" aria-label="Le cycle {ofMonth(cycle.month)}">
				{#each cycle.stations as s, i (s.id)}
					{@const action = stationAction(s)}
					{@const linked = i > 0 && cycle.stations[i - 1]!.status === 'done' && s.status === 'done'}
					<li class="station is-{s.status}" class:linked>
						{#if action}
							<button type="button" class="station-hit" title={stationTitle(s, cycle.month)} onclick={() => onAction(action)}><i class="station-dot" aria-hidden="true"></i><span class="station-label">{STATION_LABELS[s.id]}</span></button>
						{:else}
							<span class="station-hit" title={stationTitle(s, cycle.month)}><i class="station-dot" aria-hidden="true"></i><span class="station-label">{STATION_LABELS[s.id]}</span></span>
						{/if}
					</li>
				{/each}
			</ol>
		</div>
	{/if}

	{#if show('flux') && flow}
		<!-- Where the invoice goes: four groups, their parts in the tooltip -->
		<div class="portage-flow" role="img" aria-label="Chiffre d’affaires {formatEUR(flow.total)} : {flow.groups.map((g) => `${g.label} ${formatEUR(g.amount)} (${formatPct(g.percent, 0)})`).join(', ')}">
			{#each flow.groups as g (g.id)}
				<i class="portage-flow-seg is-{g.id}" style="flex-grow: {g.amount};" title={groupTitle(g)}></i>
			{/each}
		</div>
		<ul class="portage-flow-key" aria-hidden="true">
			<li title="Chiffre d’affaires {ofMonth(row.mois)}{row.a?.jours ? ` — ${row.a.jours} jours` : ''}"><span class="meta-xs">CA</span> <span class="tabular font-medium">{formatEUR(flow.total)}</span></li>
			{#each flow.groups as g (g.id)}
				<li title={groupTitle(g)}>
					<i class="portage-flow-swatch is-{g.id}"></i>
					<span class="meta-xs">{g.label}</span>
					<span class="tabular">{formatEUR(g.amount)}</span>
					<span class="meta-xs tabular">{formatPct(g.percent, 0)}</span>
				</li>
			{/each}
		</ul>
		{#if Math.abs(flow.gap) >= 1}
			<p class="meta-xs mt-1" style="color: var(--amber);" title="Les parts font {formatEUR(flow.total + flow.gap)} pour {formatEUR(flow.total)} de chiffre d’affaires">Les documents ne se recoupent pas</p>
		{/if}
	{/if}
</section>

<style>
	.portage-hero {
		padding: 0.875rem 1rem 0.75rem;
	}
	.hero-top {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		justify-content: space-between;
		gap: 0.75rem 1.5rem;
	}
	.hero-figures {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 0.75rem 2.25rem;
		min-width: 0;
	}
	.hero-kpi {
		padding-bottom: 1px;
	}
	.is-late {
		color: var(--amber);
	}
	.hero-todos {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
		max-width: 22rem;
		padding-top: 2px;
		font-size: 12px;
	}
	.hero-todo {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		max-width: 100%;
		color: var(--text);
		text-align: left;
	}
	button.hero-todo {
		cursor: pointer;
	}
	button.hero-todo:hover {
		color: var(--amber);
	}
	.hero-todo i {
		flex: none;
		width: 6px;
		height: 6px;
		border-radius: 9999px;
		background: var(--amber);
	}
	li + li .hero-todo i {
		background: color-mix(in srgb, var(--text) 35%, transparent);
	}
	.cycle {
		display: flex;
		align-items: flex-start;
		gap: 0.75rem;
		margin-top: 0.75rem;
		padding-top: 0.5rem;
		border-top: 1px solid var(--border-subtle);
	}
	.cycle-month {
		flex: none;
		display: flex;
		align-items: center;
		gap: 1px;
		width: 6.5rem;
		padding-top: 1px;
		font-size: 11px;
		color: var(--text-2);
	}
	.cycle-month span {
		flex: 1;
		text-align: center;
		color: var(--text);
		font-weight: 500;
	}
	.cycle-arrow {
		width: 1.2rem;
		height: 1.2rem;
		border-radius: 9999px;
		font-size: 14px;
		line-height: 1;
		cursor: pointer;
	}
	.cycle-arrow:hover:not(:disabled) {
		background: var(--surface-2);
		color: var(--text);
	}
	.cycle-arrow:disabled {
		opacity: 0.3;
		cursor: default;
	}
	.cycle-line {
		flex: 1;
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		min-width: 0;
	}
	.station {
		position: relative;
		display: flex;
		justify-content: center;
	}
	.station + .station::before {
		content: '';
		position: absolute;
		top: 6px;
		right: calc(50% + 8px);
		left: calc(-50% + 8px);
		height: 1px;
		background: var(--border-subtle);
	}
	.station.linked::before {
		background: var(--gain);
	}
	.station-hit {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 3px;
		min-width: 0;
		max-width: 100%;
	}
	button.station-hit {
		cursor: pointer;
	}
	.station-dot {
		width: 9px;
		height: 9px;
		margin-top: 2px;
		border-radius: 9999px;
		border: 1.5px solid color-mix(in srgb, var(--text) 35%, transparent);
		background: var(--surface);
	}
	.station-label {
		max-width: 100%;
		overflow: hidden;
		color: var(--text-2);
		font-size: 11px;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.is-done .station-dot {
		border-color: var(--gain);
		background: var(--gain);
	}
	.is-todo .station-dot {
		border-color: var(--amber);
		background: var(--amber);
	}
	.is-todo .station-label {
		color: var(--amber);
	}
	/* One alert at a time: only the next thing to do is in the alert colour */
	.is-todo ~ .is-todo .station-dot {
		border-color: color-mix(in srgb, var(--text) 45%, transparent);
		background: var(--surface);
	}
	.is-todo ~ .is-todo .station-label {
		color: var(--text);
	}
	button.station-hit:hover .station-label {
		text-decoration: underline;
	}
	.is-none .station-dot {
		border-style: dashed;
		opacity: 0.6;
	}
	.is-none .station-label {
		opacity: 0.6;
	}
	/* Phone: the month above the line, the station names on two lines */
	@media (max-width: 640px) {
		.cycle {
			flex-direction: column;
			gap: 0.4rem;
		}
		.cycle-line {
			width: 100%;
		}
		.station-label {
			white-space: normal;
			text-align: center;
			line-height: 1.2;
		}
	}
	.portage-flow {
		display: flex;
		gap: 2px;
		height: 12px;
		margin-top: 0.75rem;
		border-radius: 4px;
		overflow: hidden;
	}
	.portage-flow-seg {
		display: block;
		flex-basis: 0;
		min-width: 2px;
		border-radius: 2px;
	}
	.portage-flow-key {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 1.1rem;
		margin-top: 0.4rem;
		font-size: 12px;
	}
	.portage-flow-key li {
		display: inline-flex;
		align-items: center;
		gap: 5px;
	}
	.portage-flow-swatch {
		display: inline-block;
		width: 10px;
		height: 10px;
		border-radius: 2px;
	}
	/* What leaves in greys (the company lighter, contributions and tax darker), what stays yours in the accent, hatched beside the salary */
	.is-societe {
		background: color-mix(in srgb, var(--text) 16%, transparent);
	}
	.is-prelevements {
		background: color-mix(in srgb, var(--text) 34%, transparent);
	}
	.is-cote {
		background: repeating-linear-gradient(45deg, var(--accent) 0 2px, var(--accent-soft) 2px 6px);
	}
	.is-net {
		background: var(--accent);
	}
</style>
