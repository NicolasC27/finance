<script lang="ts">
	import Skeleton from '$lib/components/Skeleton.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import { DEDUCTIBLE_CAP, bankCreditOf, careDayOf, certificateIsOld, deductiblesOf, healthYears, isDeductible, paidInYear, type AmeliDoc, type AmeliPayment } from '$lib/ameli';
	import { AMELI_PAYMENTS_URL, AMELI_SEND_ALL_URL, AMELI_SEND_NOW_URL, ameliState, installAmeliScript, loadAmeli, openAmeliPdf } from '$lib/ameli.svelte';
	import { openDocView } from '$lib/docViewer.svelte';
	import { signedAmount } from '$lib/data';
	import { formatDateShort, formatEUR, formatMonth } from '$lib/sensitiveFormat';
	import { todayIso } from '$lib/rangeCalendar';
	import { getTransactions } from '$lib/store.svelte';
	import { LOCAL_HEADERS } from '$lib/localApi';

	/**
	 * Santé (#284): the Assurance Maladie payments sent by the Tampermonkey script from the user's
	 * own ameli session (the app never signs in to ameli). What the Sécu paid this year (to the user,
	 * to health professionals), the deductibles kept back against their yearly cap, and the payments
	 * as a list with the detail of the one picked: acts, rate, deductibles, bank credit, PDF.
	 */

	const data = $derived(ameliState.data);
	let year = $state(new Date().getFullYear());
	const years = $derived(healthYears(data.payments));
	const yearMax = $derived(Math.max(1, ...years.map((y) => y.toInsured + y.toOthers)));
	const paid = $derived(paidInYear(data.payments, year));
	const kept = $derived(deductiblesOf(data.payments, year));
	const shown = $derived(data.payments.filter((p) => Number(p.date.slice(0, 4)) === year));
	$effect(() => {
		if (years.length && !years.some((y) => y.year === year)) year = years[years.length - 1]!.year;
	});
	let picked = $state<string | null>(null);
	const current = $derived(shown.find((p) => p.key === picked) ?? shown[0] ?? null);
	const credit = $derived(current ? bankCreditOf(current, getTransactions(), (t) => signedAmount(t)) : null);

	$effect(() => {
		void loadAmeli();
		const again = () => document.visibilityState === 'visible' && void loadAmeli();
		window.addEventListener('focus', again);
		document.addEventListener('visibilitychange', again);
		return () => {
			window.removeEventListener('focus', again);
			document.removeEventListener('visibilitychange', again);
		};
	});

	const docs = $derived(data.documents ?? []);
	const attestation = $derived(docs.find((d) => d.kind === 'attestation' && d.pdf) ?? null);
	const attestationOld = $derived(attestation ? certificateIsOld(attestation.period, todayIso()) : false);
	const statements = $derived(docs.filter((d) => d.kind === 'releve'));

	function openDoc(d: AmeliDoc, title: string) {
		if (!d.pdf) return;
		void openDocView(title, async () => {
			const res = await fetch(`/__data/documents?nom=${encodeURIComponent(d.pdf!)}`, { headers: LOCAL_HEADERS, cache: 'no-store' });
			return res.ok ? res.blob() : null;
		}, 'Document introuvable dans le coffre : rouvre ameli pour le renvoyer.', { href: AMELI_PAYMENTS_URL, label: 'Ouvrir ameli ↗' });
	}

	const gauge = (v: number) => Math.min(100, Math.round((v / DEDUCTIBLE_CAP) * 100));
	/** A payment to a professional: who was paid; to the insured: the care it pays back. */
	const careLabel = (p: AmeliPayment) => (p.toInsured ? (p.acts.find((a) => !isDeductible(a))?.nature ?? p.label) : (p.payee ?? p.label));
</script>

<section class="min-h-[60vh]" aria-label="Santé">
	<PageHeader title="Santé" class="mb-4">
		{#snippet tools()}
			<span class="meta-xs">{data.readAt ? `envoyé par ameli le ${formatDateShort(data.readAt.slice(0, 10))}` : 'rien reçu d’ameli'}</span>
			<a class="btn btn-secondary btn-sm" href={AMELI_SEND_NOW_URL} target="_blank" rel="noopener" title="Ouvre ameli : le script envoie tout de suite tes paiements">Mettre à jour ↗</a>
			<a class="btn btn-ghost btn-sm" href={AMELI_SEND_ALL_URL} target="_blank" rel="noopener" title="Ouvre ameli : le script renvoie tout l’historique qu’ameli garde, depuis le premier paiement">Tout renvoyer ↗</a>
			<button type="button" class="btn btn-ghost btn-sm" title="Réinstaller le script Tampermonkey (nouvelle adresse de l’app, script perdu)" onclick={() => void installAmeliScript()}>Script</button>
		{/snippet}
	</PageHeader>

	{#if ameliState.error}<p class="meta-xs mb-3" style="color: var(--amber);" role="alert">{ameliState.error}</p>{/if}

	{#if !ameliState.loaded}
		<div class="space-y-2" aria-busy="true" aria-label="Lecture"><Skeleton h={18} w="40%" /><Skeleton h={96} /><Skeleton h={96} /></div>
	{:else if !data.payments.length && !docs.length}
		<div class="card max-w-[620px] p-4 text-[13px]">
			<h2 class="label-xs">Relier ameli</h2>
			<p class="meta-xs mt-1">ameli n’accepte que les vrais navigateurs : c’est un petit script dans ton Chrome qui envoie tes paiements à l’app, avec ta propre session. L’app ne voit jamais ton numéro ni ton mot de passe.</p>
			<ol class="mt-3 list-decimal space-y-1.5 pl-5">
				<li>Installe l’extension <a class="underline" href="https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmkbkbnna" target="_blank" rel="noopener">Tampermonkey</a> (une fois) et, dans ses réglages Chrome, active « Autoriser les scripts utilisateur ».</li>
				<li><button type="button" class="btn btn-accent btn-sm" onclick={() => void installAmeliScript()}>Installer le script Budget — ameli</button> puis « Installer » dans Tampermonkey.</li>
				<li><a class="btn btn-secondary btn-sm" href={AMELI_SEND_NOW_URL} target="_blank" rel="noopener">Ouvrir ameli ↗</a> et connecte-toi : un badge « ✓ Envoyé à Budget » apparaît en bas à droite, et tes paiements arrivent ici.</li>
			</ol>
			<p class="meta-xs mt-3">La première fois, le script envoie tout l’historique qu’ameli garde, depuis le premier paiement (quelques minutes). Ensuite c’est automatique : à chaque visite sur ameli (au plus toutes les 6 h), il envoie les paiements de l’année écoulée, leur détail et leur décompte PDF.</p>
		</div>
	{:else}
		{#if years.length > 1}
			<div class="health-years card mb-3 p-3" role="tablist" aria-label="Années">
				{#each years as y (y.year)}
					{@const total = y.toInsured + y.toOthers}
					<button type="button" role="tab" class="health-year {y.year === year ? 'is-current' : ''}" aria-selected={y.year === year} title="{y.year} : {formatEUR(total)} payés par la Sécu ({formatEUR(y.toInsured)} à toi, {formatEUR(y.toOthers)} aux soignants), {formatEUR(y.deductibles)} de franchises et participations, {y.count} paiement{y.count > 1 ? 's' : ''}" onclick={() => { year = y.year; picked = null; }}>
						<span class="health-bar" aria-hidden="true"><i class="is-others" style="height: {(y.toOthers / yearMax) * 100}%"></i><i class="is-mine" style="height: {(y.toInsured / yearMax) * 100}%"></i></span>
						<span class="tabular text-[11px]">{formatEUR(total)}</span>
						{#if y.deductibles}<span class="meta-xs tabular">−{formatEUR(y.deductibles)}</span>{/if}
						<span class="meta-xs">{y.year}</span>
					</button>
				{/each}
			</div>
		{/if}
		<div class="health-hero card mb-3 grid gap-3 p-4">
			<div>
				<p class="meta-xs">Payé par la Sécu en {year}</p>
				<p class="amount-md tabular">{formatEUR(paid.toInsured + paid.toOthers)}</p>
				<p class="meta-xs">{formatEUR(paid.toInsured)} sur ton compte · {formatEUR(paid.toOthers)} aux soignants · {paid.count} paiement{paid.count > 1 ? 's' : ''}</p>
			</div>
			{#each [{ label: 'Franchises médicales', v: kept.franchises, tip: 'Retenues sur les médicaments, actes paramédicaux et transports, plafonnées à 50 € par an' }, { label: 'Participations forfaitaires', v: kept.participations, tip: 'Retenues sur les consultations, analyses et examens, plafonnées à 50 € par an' }] as d (d.label)}
				<div title={d.tip}>
					<p class="meta-xs">{d.label} {year}</p>
					<p class="tabular"><span class="amount-md">{formatEUR(d.v)}</span> <span class="meta-xs">/ {DEDUCTIBLE_CAP} €</span></p>
					<div class="health-gauge mt-1" role="img" aria-label="{gauge(d.v)} % du plafond"><i style="width: {gauge(d.v)}%"></i></div>
					<p class="meta-xs mt-0.5">{d.v >= DEDUCTIBLE_CAP ? 'plafond atteint : plus rien de retenu cette année' : `encore ≈ ${formatEUR(DEDUCTIBLE_CAP - d.v)} avant le plafond`}</p>
				</div>
			{/each}
		</div>

		<div class="grid gap-3 @container lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
			<div class="card p-2">
				<ul class="divide-y divide-[var(--border-subtle)] text-[12px]" aria-label="Paiements ameli">
					{#each shown as p (p.key)}
						<li>
							<button type="button" class="pay-row {current?.key === p.key ? 'is-current' : ''}" aria-pressed={current?.key === p.key} onclick={() => (picked = p.key)}>
								<span class="tabular w-14 flex-none whitespace-nowrap text-secondary">{formatDateShort(p.date)}</span>
								<span class="min-w-0 flex-1 truncate" title={careLabel(p)}>{careLabel(p)}</span>
								<span class="chip {p.toInsured ? 'chip-accent' : 'chip-muted'} flex-none px-1.5 py-0 text-[10px]">{p.toInsured ? 'à toi' : 'au soignant'}</span>
								<span class="tabular w-20 flex-none text-right">{formatEUR(p.amount)}</span>
							</button>
						</li>
					{/each}
				</ul>
			</div>
			{#if current}
				<div class="card p-4 text-[13px]" aria-live="polite">
					<div class="flex flex-wrap items-baseline gap-2">
						<h2 class="font-medium">{careLabel(current)}</h2>
						<span class="min-w-0 flex-1"></span>
						<span class="amount-md tabular">{formatEUR(current.amount)}</span>
					</div>
					<p class="meta-xs mt-1">
						{current.label} · payé le {formatDateShort(current.date)}{#if careDayOf(current)} · soin du {formatDateShort(careDayOf(current)!)}{/if}{#if current.beneficiary} · pour {current.beneficiary}{/if}
					</p>
					{#if current.acts.length}
						<table class="mt-3 w-full text-[12px]">
							<thead>
								<tr class="meta-xs text-left"><th class="font-normal">Acte</th><th class="text-right font-normal">Coût</th><th class="text-right font-normal">Base</th><th class="text-right font-normal">Taux</th><th class="text-right font-normal">Remboursé</th></tr>
							</thead>
							<tbody class="divide-y divide-[var(--border-subtle)]">
								{#each current.acts as a, i (i)}
									<tr class={isDeductible(a) ? 'text-secondary' : ''}>
										<td class="py-1">{a.nature}</td>
										<td class="tabular text-right">{a.paid !== undefined ? formatEUR(a.paid) : ''}</td>
										<td class="tabular text-right">{a.base !== undefined ? formatEUR(a.base) : ''}</td>
										<td class="tabular text-right">{a.rate !== undefined ? `${a.rate} %` : ''}</td>
										<td class="tabular text-right">{formatEUR(a.refunded)}</td>
									</tr>
								{/each}
							</tbody>
						</table>
					{/if}
					<div class="mt-3 flex flex-wrap items-center gap-2">
						{#if current.toInsured}
							{#if credit}<span class="chip chip-accent">✓ virement reçu le {formatDateShort(credit.booking_date)}</span>{:else}<span class="chip chip-amber" title="Aucun crédit CPAM du même montant dans les 6 jours sur tes comptes importés">virement pas encore vu</span>{/if}
						{:else}
							<span class="meta-xs">Payé directement au soignant (tiers payant) : rien n’arrive sur ton compte.</span>
						{/if}
						<span class="min-w-0 flex-1"></span>
						{#if current.pdf}<button type="button" class="btn btn-secondary btn-sm" onclick={() => openAmeliPdf(current!)}>Décompte PDF</button>{/if}
					</div>
				</div>
			{/if}
		</div>
	{/if}

	{#if ameliState.loaded && docs.length}
		<div class="card mt-3 p-4 text-[13px]" aria-label="Documents ameli">
			<div class="flex flex-wrap items-baseline gap-2">
				<h2 class="label-xs">Documents</h2>
				<span class="meta-xs">gardés dans le coffre, envoyés par le script ameli</span>
			</div>
			<div class="mt-2 flex flex-wrap items-center gap-2">
				<span class="meta-xs w-36 flex-none">Attestation de droits</span>
				{#if attestation}
					<button type="button" class="chip {attestationOld ? 'chip-amber' : 'chip-accent'} px-2 py-0.5 text-[11px]" onclick={() => openDoc(attestation!, `Attestation de droits · ${formatDateShort(attestation!.period)}`)}>du {formatDateShort(attestation.period)}</button>
					{#if attestationOld}<span class="meta-xs" title="Un employeur ou une mutuelle en demande souvent une de moins de 3 mois">plus de 3 mois</span><a class="btn btn-ghost btn-sm" href={AMELI_SEND_NOW_URL} target="_blank" rel="noopener" title="Ouvre ameli : le script envoie une attestation du jour">Renouveler ↗</a>{/if}
				{:else}
					<span class="meta-xs">pas encore reçue (elle arrive une fois par mois)</span>
				{/if}
			</div>
			{#if statements.length}
				<div class="mt-2 flex flex-wrap items-start gap-2">
					<span class="meta-xs w-36 flex-none pt-0.5">Relevés mensuels</span>
					<div class="flex min-w-0 flex-1 flex-wrap gap-1.5">
						{#each statements as d (d.key)}
							<button type="button" class="chip {d.pdf ? 'chip-outline' : 'chip-muted'} px-2 py-0.5 text-[11px]" disabled={!d.pdf} title={d.pdf ? `Relevé ${formatMonth(d.period)}${d.type ? ` · ${d.type}` : ''}` : 'PDF pas fourni par ameli : réessaie plus tard (Tout renvoyer)'} onclick={() => openDoc(d, `Relevé mensuel · ${formatMonth(d.period)}`)}>{formatMonth(d.period)}</button>
						{/each}
					</div>
				</div>
			{/if}
		</div>
	{/if}
</section>

<style>
	.health-hero {
		grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
	}
.health-years {
		display: flex;
		gap: 0.25rem;
		overflow-x: auto;
	}
	.health-year {
		display: flex;
		min-width: 4.5rem;
		flex: 1 0 4.5rem;
		flex-direction: column;
		align-items: center;
		gap: 0.15rem;
		padding: 0.35rem 0.25rem;
		border-radius: 6px;
	}
	.health-year:hover,
	.health-year.is-current {
		background-color: var(--surface-hover, rgba(127, 127, 127, 0.08));
	}
	.health-year.is-current .meta-xs:last-child {
		color: var(--accent);
		font-weight: 600;
	}
	.health-bar {
		display: flex;
		height: 56px;
		width: 14px;
		flex-direction: column-reverse;
		justify-content: flex-start;
		border-radius: 3px;
		background-color: var(--border-subtle);
		overflow: hidden;
	}
	.health-bar i {
		display: block;
		width: 100%;
	}
	.health-bar .is-mine {
		background-color: var(--accent);
	}
	.health-bar .is-others {
		background-color: color-mix(in srgb, var(--accent) 40%, transparent);
	}
		.health-gauge {
		height: 4px;
		border-radius: 2px;
		background-color: var(--border-subtle);
		overflow: hidden;
	}
	.health-gauge i {
		display: block;
		height: 100%;
		background-color: var(--accent);
	}
	.pay-row {
		display: flex;
		width: 100%;
		align-items: center;
		gap: 0.5rem;
		padding: 0.35rem 0.5rem;
		border-radius: 4px;
		text-align: left;
	}
	.pay-row:hover,
	.pay-row.is-current {
		background-color: var(--surface-hover, rgba(127, 127, 127, 0.08));
	}
</style>
