<script lang="ts">
	import { onMount } from 'svelte';
	import { CULTURE_AMOUNTS, RESALE_MAX_PERCENT, RESALE_MIN_PERCENT, daysLeftToRequest, expiresSoon, mentionsAmount, monthlyVoucherUse, recipientName, requestStage, requestedMonth, resalePlan, trackRequest } from '$lib/cultureRequest';
	import { closeCultureComposer, cultureRequest, setCultureResalePercent, isDraftEdited, loadCultureFormStatus, markCultureRequestDone, openCultureForm, prepareCultureForm, prepareCultureReminder, resetCultureDraft, sendCultureForm } from '$lib/cultureRequest.svelte';
	import { portageState } from '$lib/portage.svelte';
	import { todayIso } from '$lib/rangeCalendar';
	import { formatDateShort, formatEUR, formatMonth } from '$lib/sensitiveFormat';
	import { showToast } from '$lib/ui.svelte';

	/**
	 * Culture voucher request (#391): the checkbook stays in the block, and picking an amount opens a
	 * window with the signed form and the mail. Sending is a long slide, never a stray click.
	 */

	let { ink, netRatio = null, balance, expireOn = null }: { ink: string; netRatio?: number | null; balance: number; expireOn?: string | null } = $props();

	const SEND_AT = 0.92;
	const MAX_AMOUNT = CULTURE_AMOUNTS[CULTURE_AMOUNTS.length - 1];

	const today = todayIso();
	const stage = $derived(requestStage(today, cultureRequest.last));
	const daysLeft = daysLeftToRequest(today);
	const monthLabel = formatMonth(requestedMonth(today)).toLowerCase();
	let amount = $state<number | null>(cultureRequest.preview?.amount ?? cultureRequest.last?.amount ?? null);
	const filled = $derived(amount === null ? 0 : CULTURE_AMOUNTS.findIndex((a) => a === amount) + 1);
	const draft = $derived(cultureRequest.preview);
	const amountMissing = $derived(draft !== null && !draft.reminder && !mentionsAmount(draft.body, draft.amount));
	const tracking = $derived(trackRequest(cultureRequest.last, portageState.data.cheques.credits, today));
	const monthlyUse = $derived(monthlyVoucherUse(portageState.data.cheques.depenses, today));
	const notchAt = (value: number) => (Math.min(value, MAX_AMOUNT) / MAX_AMOUNT) * 100;

	let planning = $state(false);
	let sold = $state(0);
	const soldNow = $derived(Math.min(sold, amount ?? 0));
	const ratePercent = $derived(cultureRequest.resalePercent);
	const plan = $derived(netRatio ? resalePlan(soldNow, netRatio, ratePercent / 100) : null);

	let dialog = $state<HTMLDialogElement | null>(null);
	let sliding = false;

	onMount(() => void loadCultureFormStatus());

	$effect(() => {
		if (!dialog) return;
		if (cultureRequest.composing && !dialog.open) dialog.showModal();
		if (!cultureRequest.composing && dialog.open) dialog.close();
	});

	function pick(value: number) {
		amount = value;
		void prepareCultureForm(value);
	}

	function startSlide(e: PointerEvent, value: number) {
		if (e.button !== 0) return;
		sliding = true;
		amount = value;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}

	function slide(e: PointerEvent) {
		if (!sliding) return;
		const leaf = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-leaf]');
		if (leaf) amount = Number(leaf.dataset.leaf);
	}

	function endSlide() {
		if (!sliding) return;
		sliding = false;
		if (amount !== null) void prepareCultureForm(amount);
	}

	function alreadyDone() {
		showToast('Demande notée pour ce mois', 'Annuler', markCultureRequestDone());
	}

	let track = $state<HTMLElement | null>(null);
	let progress = $state(0);
	let dragging = $state(false);
	let dragFrom = 0;
	let dragRange = 1;

	function startSend(e: PointerEvent) {
		if (e.button !== 0 || cultureRequest.busy || !track) return;
		const handle = e.currentTarget as HTMLElement;
		handle.setPointerCapture(e.pointerId);
		dragFrom = e.clientX;
		dragRange = Math.max(1, track.clientWidth - handle.offsetWidth - 8);
		dragging = true;
	}

	function moveSend(e: PointerEvent) {
		if (dragging) progress = Math.min(1, Math.max(0, (e.clientX - dragFrom) / dragRange));
	}

	async function release() {
		if (!dragging) return;
		dragging = false;
		if (progress >= SEND_AT) await send();
		else progress = 0;
	}

	async function send() {
		if (!cultureRequest.canSend) {
			cultureRequest.error = 'Envoi coupé sur l’app de test : rien n’est parti.';
			progress = 0;
			return;
		}
		progress = 1;
		const sent = await sendCultureForm();
		progress = 0;
		if (sent) showToast('Mail envoyé');
	}

	function backdropClose(e: MouseEvent) {
		if (e.target === dialog && !dragging) closeCultureComposer();
	}
</script>

{#snippet book()}
	<div class="book" style="--ink: {ink};">
		<div class="stub">
			<strong class="tabular">{amount === null ? 'Combien ?' : formatEUR(amount)}</strong>
			{#if amount !== null && netRatio}<span class="tabular" title="Ce que ces chèques auraient donné en salaire net, avant impôt">≈ {formatEUR(Math.round(amount * netRatio))} de net</span>{/if}
		</div>
		<div class="leaves" role="radiogroup" aria-label="Montant demandé">
			{#if balance > 0}<i class="notch" style="left: {notchAt(balance)}%;" title="Ton solde : {formatEUR(balance)}"></i>{/if}
			{#if monthlyUse}<i class="notch is-use" style="left: {notchAt(monthlyUse)}%;" title="Dépensé en moyenne : {formatEUR(monthlyUse)} par mois"></i>{/if}
			{#each CULTURE_AMOUNTS as value, i (value)}
				<button
					type="button"
					role="radio"
					aria-checked={amount === value}
					class="leaf tabular"
					class:is-filled={i < filled}
					class:is-top={i === filled - 1}
					style="--i: {i};"
					data-leaf={value}
					title="Demander {value} € de chèques"
					onpointerdown={(e) => startSlide(e, value)}
					onpointermove={slide}
					onpointerup={endSlide}
					onpointercancel={endSlide}
					onclick={(e) => e.detail === 0 && pick(value)}>{value}</button
				>
			{/each}
		</div>
	</div>
{/snippet}

{#if cultureRequest.available && tracking}
	<div class="tracking mt-2" class:is-late={tracking.state === 'late'} data-culture-tracking>
		{#if tracking.state === 'received'}
			<p>{formatEUR(cultureRequest.last?.amount ?? 0)} reçus le {formatDateShort(tracking.date)}</p>
		{:else if tracking.state === 'waiting'}
			<p>{formatEUR(cultureRequest.last?.amount ?? 0)} demandés le {formatDateShort(cultureRequest.last?.sentOn ?? '')}, crédit attendu vers le {formatDateShort(tracking.expected)}</p>
		{:else}
			<p>{formatEUR(cultureRequest.last?.amount ?? 0)} pas reçus, attendus vers le {formatDateShort(tracking.expected)}{cultureRequest.last?.remindedOn ? `, relancé le ${formatDateShort(cultureRequest.last.remindedOn)}` : ''}</p>
			<button type="button" class="btn btn-secondary big" disabled={cultureRequest.busy} onclick={() => prepareCultureReminder(formatDateShort(cultureRequest.last?.sentOn ?? ''))}>Préparer une relance</button>
		{/if}
	</div>
{/if}

{#if cultureRequest.available && stage === 'done' && !tracking && cultureRequest.last?.sentOn}
	<p class="meta-xs mt-2" data-culture-request>Chèques demandés le {formatDateShort(cultureRequest.last.sentOn)}{cultureRequest.last.amount ? ` : ${formatEUR(cultureRequest.last.amount)}` : ''}</p>
{:else if cultureRequest.available && stage === 'open'}
	<div class="request mt-3" data-culture-request>
		<div class="head">
			<p>Tes chèques de {monthLabel}</p>
			<span class="meta-xs tabular">{daysLeft === 0 ? 'dernier jour' : `encore ${daysLeft} jour${daysLeft > 1 ? 's' : ''}`}</span>
		</div>
		{@render book()}
		<div class="foot">
			<span class="meta-xs tabular">Choisis un montant pour préparer le mail</span>
			<button type="button" class="btn btn-secondary big" onclick={alreadyDone}>Déjà fait</button>
		</div>
		{#if cultureRequest.error && !cultureRequest.composing}<p class="meta-xs warn" role="alert">{cultureRequest.error}</p>{/if}
	</div>
{/if}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="composer" style="--ink: {ink};" aria-label="Demande de chèques culture" onclose={closeCultureComposer} onclick={backdropClose}>
	{#if draft}
		<div class="sheet-area" class:is-busy={cultureRequest.busy}>
			{#if draft.thumb}
				<button type="button" class="paper" title="Ouvrir le formulaire signé" aria-label="Ouvrir le formulaire signé" onclick={openCultureForm}>
					<img src="data:image/png;base64,{draft.thumb}" alt="" />
					<span class="open-hint">Voir le PDF signé</span>
				</button>
			{/if}
			<div class="main">
				<header>
					<h2>{draft.reminder ? 'Relance à' : 'Chèques de'} {draft.reminder ? recipientName(draft.to) : monthLabel}</h2>
					<button type="button" class="close" aria-label="Fermer" title="Fermer (Échap), ton texte est gardé" onclick={closeCultureComposer}>×</button>
				</header>

				{#if !draft.reminder}
					{@render book()}
					<div class="facts meta-xs tabular">
						<span>Solde {formatEUR(balance)}</span>
						{#if monthlyUse}<span>≈ {formatEUR(monthlyUse)} dépensés par mois</span>{/if}
						{#if expiresSoon(expireOn, today) && expireOn}<span class="warn">expire le {formatDateShort(expireOn)}</span>{/if}
						{#if amount !== null && netRatio}<button type="button" class="btn btn-secondary big ml-auto" aria-expanded={planning} onclick={() => (planning = !planning)}>En céder à un proche</button>{/if}
					</div>
					{#if planning && amount !== null && plan}
						<div class="plan">
							<label class="meta-xs" for="culture-sold">À céder : <strong class="tabular">{formatEUR(soldNow)}</strong>, tu gardes <strong class="tabular">{formatEUR(amount - soldNow)}</strong></label>
							<input id="culture-sold" type="range" min="0" max={amount} step="50" value={soldNow} oninput={(e) => (sold = Number(e.currentTarget.value))} />
							<div class="rate">
								<label class="meta-xs" for="culture-rate">Prix de revente</label>
								<input id="culture-rate" type="range" min={RESALE_MIN_PERCENT} max={RESALE_MAX_PERCENT} step="1" value={ratePercent} oninput={(e) => setCultureResalePercent(Number(e.currentTarget.value))} />
								<span class="percent"><input type="number" inputmode="numeric" class="tabular" min={RESALE_MIN_PERCENT} max={RESALE_MAX_PERCENT} step="1" value={ratePercent} aria-label="Prix de revente en pourcentage" onchange={(e) => setCultureResalePercent(Number(e.currentTarget.value))} /> %</span>
							</div>
							{#if soldNow > 0}<p class="meta-xs tabular" data-culture-plan>À {ratePercent} %, tu reçois {formatEUR(plan.received)}, soit {plan.gain === 0 ? 'autant' : `${formatEUR(Math.abs(plan.gain))} de ${plan.gain > 0 ? 'plus' : 'moins'}`} qu’en salaire net.</p>{/if}
							{#if netRatio}<p class="meta-xs tabular">Au-dessus de {Math.round(netRatio * 100)} %, céder rapporte plus que le salaire.</p>{/if}
						</div>
					{/if}
				{/if}

				<div class="letter">
					<p class="to"><span class="avatar" aria-hidden="true">{recipientName(draft.to).charAt(0)}</span><span class="name">{recipientName(draft.to)}</span><span class="meta-xs truncate">{draft.to}</span>{#if isDraftEdited(draft)}<button type="button" class="btn btn-secondary big ml-auto" onclick={resetCultureDraft}>Texte d’origine</button>{/if}</p>
					<input class="subject" bind:value={draft.subject} maxlength="200" aria-label="Objet du mail" spellcheck="false" lang="fr" />
					<textarea class="body" bind:value={draft.body} maxlength="4000" rows="7" aria-label="Message" spellcheck="false" lang="fr"></textarea>
					{#if amountMissing}<p class="meta-xs warn">Le message ne cite plus {draft.amount} €, le formulaire si.</p>{/if}
				</div>

				{#if cultureRequest.error}<p class="meta-xs warn" role="alert">{cultureRequest.error}</p>{/if}
				<div class="slide" bind:this={track} style="--p: {progress};" class:is-dragging={dragging} data-culture-slide>
					<div class="fill"></div>
					<span class="slide-label">{cultureRequest.busy && progress === 1 ? 'Envoi…' : `Glisse pour ${draft.reminder ? 'relancer' : 'envoyer à'} ${recipientName(draft.to)}`}</span>
					<button type="button" class="handle" disabled={cultureRequest.busy} aria-label="{draft.reminder ? 'Relancer' : 'Envoyer à'} {recipientName(draft.to)}" onpointerdown={startSend} onpointermove={moveSend} onpointerup={release} onpointercancel={release} onclick={(e) => e.detail === 0 && send()}>
						<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
					</button>
				</div>
			</div>
		</div>
	{/if}
</dialog>

<style>
	.request {
		display: grid;
		gap: 8px;
		padding-top: 10px;
		border-top: 1px solid var(--border);
	}
	.head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 10px;
	}
	.head p {
		font-size: 13px;
		font-weight: 500;
		color: var(--text);
	}
	.foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
	}
	.big {
		min-height: 34px;
		padding-inline: 14px;
		font-size: 12px;
	}
	.tracking {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		font-size: 12px;
		color: var(--text-2);
	}
	.tracking.is-late p {
		color: var(--amber);
	}
	.book {
		display: grid;
		grid-template-columns: minmax(112px, 1fr) minmax(0, 3fr);
		height: 64px;
		overflow: hidden;
		border: 1px solid color-mix(in oklab, var(--ink) 32%, transparent);
		border-radius: 8px;
	}
	.stub {
		display: flex;
		flex-direction: column;
		justify-content: center;
		min-width: 0;
		padding-inline: 12px;
		color: var(--ink);
		white-space: nowrap;
	}
	.stub strong {
		font-size: 18px;
		font-weight: 600;
		line-height: 1.2;
	}
	.stub span {
		font-size: 11px;
		color: var(--text-2);
	}
	.leaves {
		position: relative;
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		touch-action: none;
	}
	.leaf {
		font-size: 14px;
		color: var(--text-2);
		border-left: 1px dashed color-mix(in oklab, var(--ink) 45%, transparent);
		user-select: none;
		transition:
			background-color 130ms ease calc(var(--i) * 40ms),
			color 130ms ease calc(var(--i) * 40ms);
	}
	.leaf:hover {
		color: var(--text);
		background-color: color-mix(in oklab, var(--ink) 8%, transparent);
	}
	.leaf.is-filled {
		background:
			repeating-radial-gradient(circle at 15% 130%, color-mix(in oklab, var(--ink) 26%, transparent) 0 1px, transparent 1px 5px),
			color-mix(in oklab, var(--ink) 12%, transparent);
		color: var(--text);
	}
	.leaf.is-top {
		background:
			repeating-radial-gradient(circle at 15% 130%, rgb(255 255 255 / 0.16) 0 1px, transparent 1px 5px),
			var(--ink);
		color: var(--surface);
		font-weight: 600;
	}
	.notch {
		position: absolute;
		top: 0;
		z-index: 1;
		width: 0;
		height: 0;
		margin-left: -5px;
		border-inline: 5px solid transparent;
		border-top: 7px solid var(--text);
	}
	.notch.is-use {
		top: auto;
		bottom: 0;
		border-top: 0;
		border-bottom: 7px solid var(--text-2);
	}
	.warn {
		color: var(--amber);
	}

	.composer {
		width: min(980px, calc(100vw - 24px));
		max-height: calc(100dvh - 24px);
		margin: auto;
		padding: 0;
		overflow: auto;
		color: var(--text);
		background: var(--surface);
		border: 0;
		border-radius: 16px;
		box-shadow: 0 24px 80px rgb(0 0 0 / 0.35);
	}
	.composer[open] {
		animation: rise 220ms cubic-bezier(0.2, 0.8, 0.2, 1);
	}
	.composer::backdrop {
		background: rgb(10 12 20 / 0.5);
		backdrop-filter: blur(3px);
	}
	@keyframes rise {
		from {
			opacity: 0;
			transform: translateY(14px) scale(0.985);
		}
	}
	.sheet-area {
		display: grid;
		gap: 20px;
		padding: 20px;
		transition: opacity 120ms ease;
	}
	.sheet-area.is-busy .paper {
		opacity: 0.6;
	}
	@media (min-width: 760px) {
		.sheet-area:has(.paper) {
			grid-template-columns: 340px minmax(0, 1fr);
			padding: 24px;
		}
	}
	.paper {
		position: relative;
		align-self: start;
		overflow: hidden;
		padding: 0;
		background: #fff;
		border-radius: 3px;
		box-shadow:
			0 0 0 1px var(--border),
			6px 8px 0 color-mix(in oklab, var(--ink) 20%, transparent);
		transform: rotate(-1.2deg);
		transition: transform 160ms ease;
	}
	.paper:hover {
		transform: rotate(0deg) scale(1.015);
	}
	.paper img {
		display: block;
		width: 100%;
	}
	.open-hint {
		position: absolute;
		right: 8px;
		bottom: 8px;
		padding: 4px 10px;
		font-size: 11px;
		color: #fff;
		background: rgb(0 0 0 / 0.65);
		border-radius: 999px;
		opacity: 0;
		transition: opacity 120ms ease;
	}
	.paper:hover .open-hint,
	.paper:focus-visible .open-hint {
		opacity: 1;
	}
	.main {
		display: grid;
		gap: 12px;
		min-width: 0;
	}
	.main header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}
	.main h2 {
		font-family: var(--font-display, serif);
		font-size: 24px;
		font-weight: 500;
		line-height: 1.15;
	}
	.close {
		flex: none;
		width: 38px;
		height: 38px;
		font-size: 22px;
		line-height: 1;
		color: var(--text-2);
		border-radius: 10px;
	}
	.close:hover {
		color: var(--text);
		background: var(--surface-2);
	}
	.facts {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px;
		min-height: 34px;
	}
	.plan {
		display: grid;
		gap: 6px;
	}
	.plan input {
		width: 100%;
		height: 24px;
		accent-color: var(--ink);
	}
	.rate {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		gap: 10px;
	}
	.percent {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: 13px;
	}
	.percent input {
		width: 58px;
		height: 34px;
		padding-inline: 8px;
		font-size: 14px;
		text-align: right;
		color: var(--text);
		background: var(--surface-2);
		border: 1px solid transparent;
		border-radius: 8px;
	}
	.percent input:focus {
		outline: none;
		border-color: var(--ink);
	}
	.letter {
		display: grid;
		gap: 6px;
		min-width: 0;
	}
	.to {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		min-height: 34px;
	}
	.avatar {
		flex: none;
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		font-size: 12px;
		font-weight: 600;
		color: var(--surface);
		background: var(--ink);
		border-radius: 50%;
	}
	.name {
		font-size: 14px;
		font-weight: 500;
	}
	.subject,
	.body {
		width: 100%;
		min-width: 0;
		padding: 7px 10px;
		font-size: 14px;
		line-height: 1.5;
		color: var(--text);
		background: var(--surface-2);
		border: 1px solid transparent;
		border-radius: 8px;
	}
	.subject {
		font-weight: 500;
	}
	.body {
		resize: none;
		field-sizing: content;
		min-height: 7lh;
	}
	.subject:focus,
	.body:focus {
		outline: none;
		border-color: var(--ink);
	}
	.slide {
		position: relative;
		height: 56px;
		overflow: hidden;
		background: color-mix(in oklab, var(--ink) 12%, transparent);
		border-radius: 999px;
		user-select: none;
	}
	.fill {
		position: absolute;
		inset: 0 auto 0 0;
		width: calc(52px + (100% - 56px) * var(--p));
		background: var(--ink);
		border-radius: 999px;
		transition: width 220ms cubic-bezier(0.2, 0.8, 0.2, 1);
	}
	.slide-label {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		padding-inline: 60px;
		font-size: 14px;
		font-weight: 500;
		text-align: center;
		color: var(--ink);
		opacity: calc(1 - var(--p) * 1.4);
	}
	.handle {
		position: absolute;
		top: 4px;
		left: calc(4px + (100% - 56px) * var(--p));
		display: grid;
		place-items: center;
		width: 48px;
		height: 48px;
		color: var(--ink);
		background: var(--surface);
		border-radius: 50%;
		box-shadow: 0 2px 8px rgb(0 0 0 / 0.25);
		cursor: grab;
		touch-action: none;
		transition: left 220ms cubic-bezier(0.2, 0.8, 0.2, 1);
	}
	.is-dragging .handle {
		cursor: grabbing;
		transition: none;
	}
	.is-dragging .fill {
		transition: none;
	}
	.handle svg {
		width: 22px;
		height: 22px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2.2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	@media (prefers-reduced-motion: reduce) {
		.leaf,
		.paper,
		.fill,
		.handle {
			transition: none;
		}
		.composer[open] {
			animation: none;
		}
	}
</style>
