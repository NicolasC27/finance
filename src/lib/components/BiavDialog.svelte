<script lang="ts">
	import { modal } from '$lib/actions/modal';
	import { ADHERENT_FIELDS, missingFields, type AdherentText, type BiavPlan } from '$lib/biav';
	import { formatEUR } from '$lib/sensitiveFormat';
	import { portageState, setAdherentCivility, setAdherentField } from '$lib/portage.svelte';
	import { todayIso } from '$lib/rangeCalendar';
	import { closeSavingsForm, downloadSavingsForm, forgetNir, openSavingsForm, prepareSavingsForm, saveNir, savingsForm, sendSavingsForm } from '$lib/savingsForm.svelte';
	import { showSuccess } from '$lib/ui.svelte';

	/**
	 * AXA payment form 42d from the simulator (#480): the coordinates are typed once and kept in the
	 * portage data; the form is filled with the voluntary payment of each plan on its fund, signed,
	 * shown, and mailed to the employer only on an explicit, confirmed click. The social security
	 * number (#481) is typed into a password field and kept in the system keyring by the server: the
	 * browser only ever sees its last two digits.
	 */

	let {
		plans,
		entry,
		onClose
	}: {
		/** Plans with a voluntary payment: amount (€) and fund (id and name). */
		plans: { plan: BiavPlan; label: string; amount: number; fund: string; fundName: string }[];
		/** Company entry date (AAAA-MM-JJ), from the activity account. */
		entry: string | null;
		onClose: () => void;
	} = $props();

	const adherent = $derived(portageState.data.adherent);
	const missing = $derived(missingFields(adherent));
	let refused = $state<Partial<Record<AdherentText, boolean>>>({});
	let confirming = $state(false);
	let nirInput = $state('');
	let nirEditing = $state(false);

	async function keepNir() {
		if (await saveNir(nirInput)) {
			nirInput = '';
			nirEditing = false;
		}
	}

	const request = () => ({
		amounts: { pei: plans.find((p) => p.plan === 'pei')?.amount ?? 0, pereco: plans.find((p) => p.plan === 'pereco')?.amount ?? 0 },
		funds: { pei: plans.find((p) => p.plan === 'pei')?.fund ?? 'monetaire', pereco: plans.find((p) => p.plan === 'pereco')?.fund ?? 'horizon-equilibre' },
		adherent: $state.snapshot(adherent),
		...(entry ? { entry } : {})
	});

	const stale = $derived(!!savingsForm.preview && (JSON.stringify(savingsForm.preview.input) !== JSON.stringify(request()) || savingsForm.preview.nir !== savingsForm.nir));

	function save(key: AdherentText, value: string) {
		refused = { ...refused, [key]: !setAdherentField(key, value) };
	}

	async function fill() {
		confirming = false;
		if (nirInput.trim() && !(await saveNir(nirInput))) return;
		nirInput = '';
		nirEditing = false;
		await prepareSavingsForm(request());
	}

	async function send() {
		if (!confirming) {
			confirming = true;
			return;
		}
		confirming = false;
		if (await sendSavingsForm(todayIso())) {
			showSuccess('Bulletin 42d envoyé à InfoPortage');
			close();
		}
	}

	function close() {
		closeSavingsForm();
		onClose();
	}

	const fileName = $derived(`BIAV - ${todayIso().slice(0, 7)}.pdf`);
</script>

<div class="dialog-backdrop fixed inset-0 z-50 flex items-center justify-center p-4" role="presentation" onclick={(e) => e.target === e.currentTarget && close()}>
	<div class="dialog-panel biav @container max-h-[92vh] w-full max-w-[960px] overflow-y-auto rounded-lg border p-5" style="border-color: var(--hairline); background-color: var(--surface);" role="dialog" aria-modal="true" aria-labelledby="biav-title" use:modal={{ onEscape: close }} data-biav>
		<div class="flex items-baseline justify-between gap-3">
			<h2 id="biav-title" class="serif text-xl">Bulletin de versement AXA (42d)</h2>
			<button type="button" class="biav-link" onclick={close}>fermer</button>
		</div>
		<p class="mt-1 text-secondary">
			{#each plans as p, i (p.plan)}{i ? ' · ' : ''}<b class="font-medium" style="color: var(--text);">{p.label} {formatEUR(p.amount)}</b> sur {p.fundName}{/each}
		</p>

		<div class="biav-grid mt-4">
			<section aria-label="Mes coordonnées">
				<h3 class="label-xs">Mes coordonnées</h3>
				<p class="biav-note mt-1">Gardées dans tes données chiffrées, reprises à chaque bulletin.</p>
				<div class="mt-3 flex items-center gap-4" role="radiogroup" aria-label="Civilité">
					{#each ['M', 'Mme'] as const as c (c)}
						<label class="flex cursor-pointer items-center gap-1.5"><input type="radio" name="biav-civilite" checked={(adherent?.civilite ?? 'M') === c} onchange={() => setAdherentCivility(c)} />{c === 'M' ? 'M.' : 'Mme'}</label>
					{/each}
				</div>
				<div class="biav-fields mt-3">
					{#each ADHERENT_FIELDS as f (f.key)}
						<label class="biav-field is-{f.width}">
							<span class="biav-label">{f.label}</span>
							<input
								class="input-surface w-full"
								class:is-refused={refused[f.key]}
								type={f.type}
								value={adherent?.[f.key] ?? ''}
								placeholder={f.key === 'pays' ? 'France' : ''}
								autocomplete="off"
								aria-invalid={refused[f.key] ? 'true' : undefined}
								onchange={(e) => save(f.key, (e.currentTarget as HTMLInputElement).value)}
							/>
							{#if refused[f.key]}<span class="biav-note warn">{f.key === 'cp' ? '5 chiffres' : f.key === 'tel' ? '10 chiffres' : f.key === 'email' ? 'adresse e-mail attendue' : 'pas imprimable sur le bulletin'}</span>{/if}
						</label>
					{/each}
				</div>
				<div class="mt-4" data-biav-nir>
					<span class="biav-label">N° de sécurité sociale</span>
					{#if savingsForm.nir && !nirEditing}
						<p class="mt-1 flex flex-wrap items-center gap-3">
							<span>Enregistré dans le trousseau du système · {savingsForm.nir}</span>
							<button type="button" class="biav-link" onclick={() => (nirEditing = true)}>remplacer</button>
							<button type="button" class="biav-link" disabled={savingsForm.busy} onclick={() => void forgetNir()}>effacer</button>
						</p>
					{:else}
						<form class="mt-1 flex flex-wrap items-center gap-2" onsubmit={(e) => (e.preventDefault(), void keepNir())}>
							<input class="input-surface w-[16em]" type="password" inputmode="numeric" autocomplete="off" spellcheck="false" aria-label="N° de sécurité sociale" placeholder="13 chiffres (clé facultative)" bind:value={nirInput} />
							<button type="submit" class="btn btn-secondary btn-sm" disabled={savingsForm.busy || nirInput.replace(/\s/g, '').length < 13}>Enregistrer</button>
							{#if nirEditing}<button type="button" class="biav-link" onclick={() => ((nirEditing = false), (nirInput = ''))}>annuler</button>{/if}
						</form>
						<p class="biav-note mt-1">Gardé dans le trousseau du système, pas dans tes données ; l’app n’en affiche que les deux derniers chiffres. Sans lui, il s’écrit à la main.</p>
					{/if}
				</div>
			</section>

			<section aria-label="Bulletin rempli" class="biav-side">
				{#if savingsForm.preview}
					{@const f = savingsForm.preview}
					{#if f.thumb}
						<button type="button" class="biav-thumb" title="Ouvrir le bulletin rempli" onclick={openSavingsForm}><img src="data:image/png;base64,{f.thumb}" alt="Page 2 du bulletin rempli" /></button>
					{/if}
					<div class="mt-2 flex flex-wrap items-center gap-3">
						<button type="button" class="biav-link" onclick={openSavingsForm}>ouvrir</button>
						<button type="button" class="biav-link" onclick={() => downloadSavingsForm(fileName)}>enregistrer le PDF</button>
						{#if stale}<button type="button" class="biav-link warn" onclick={fill}>coordonnées changées : remplir à nouveau</button>{/if}
					</div>
					<p class="biav-note mt-2">À la main : {f.byHand.join(', ')}.</p>
					<p class="mt-3"><span class="biav-label">À</span> <span class="tabular">{f.to}</span></p>
					<label class="mt-2 block"><span class="biav-label">Objet</span><input class="input-surface mt-1 w-full" bind:value={f.subject} /></label>
					<label class="mt-2 block"><span class="biav-label">Message</span><textarea class="input-surface mt-1 w-full" rows="6" bind:value={f.body}></textarea></label>
				{:else}
					<p class="biav-empty">Remplis tes coordonnées, puis le bulletin : il sort signé, daté du jour, avec la mention Lu et approuvé.</p>
				{/if}
				{#if savingsForm.error}<p class="biav-note warn mt-2" role="alert">{savingsForm.error}</p>{/if}
			</section>
		</div>

		<div class="mt-4 flex flex-wrap items-center gap-3 border-t pt-4" style="border-color: var(--hairline);">
			<button type="button" class="btn btn-primary btn-sm" disabled={savingsForm.busy || !plans.length} onclick={fill}>{savingsForm.preview ? 'Remplir à nouveau' : 'Remplir le bulletin'}</button>
			{#if missing.length}<span class="biav-note">Encore vide : {missing.join(', ').toLowerCase()}</span>{/if}
			<span class="flex-1"></span>
			{#if savingsForm.preview}
				{#if !savingsForm.canSend}
					<span class="biav-note">Envoi coupé dans l’app de test</span>
				{:else if missing.length}
					<span class="biav-note">Envoi possible une fois tout rempli</span>
				{:else}
					{#if confirming}<button type="button" class="biav-link" onclick={() => (confirming = false)}>annuler</button>{/if}
					<button type="button" class="btn btn-sm {confirming ? 'btn-primary' : 'btn-secondary'}" disabled={savingsForm.busy || stale} onclick={send}>{confirming ? `Confirmer l’envoi à ${savingsForm.preview.to}` : 'Envoyer à InfoPortage'}</button>
				{/if}
			{/if}
		</div>
	</div>
</div>

<style>
	.biav-grid {
		display: grid;
		gap: 20px;
	}
	@container (min-width: 720px) {
		.biav-grid {
			grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
		}
	}
	.biav-fields {
		display: grid;
		grid-template-columns: repeat(6, minmax(0, 1fr));
		gap: 10px 12px;
	}
	.biav-field {
		display: flex;
		min-width: 0;
		flex-direction: column;
		gap: 3px;
		grid-column: span 2;
	}
	.biav-field.is-md {
		grid-column: span 4;
	}
	.biav-field.is-lg {
		grid-column: span 6;
	}
	.biav-label {
		font-size: 12px;
		color: var(--text-2);
	}
	.biav-note {
		font-size: 12px;
		color: var(--text-2);
	}
	.warn {
		color: var(--amber);
	}
	.is-refused {
		border-color: var(--amber);
	}
	.biav-link {
		color: var(--text-2);
		text-decoration: underline;
		text-underline-offset: 2px;
		cursor: pointer;
	}
	.biav-link:hover {
		color: var(--text);
	}
	.biav-thumb {
		display: block;
		width: 100%;
		overflow: hidden;
		border: 1px solid var(--hairline);
		border-radius: 8px;
		background: #fff;
		cursor: zoom-in;
	}
	.biav-thumb img {
		display: block;
		width: 100%;
		height: auto;
	}
	.biav-empty {
		display: flex;
		min-height: 220px;
		align-items: center;
		justify-content: center;
		padding: 16px;
		border: 1px dashed var(--border);
		border-radius: 8px;
		text-align: center;
		color: var(--text-2);
	}
</style>
