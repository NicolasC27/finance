<script lang="ts">
	import { modal } from '$lib/actions/modal';
	import { closeConnector, connectorMeta, connectorUi, isConnected, lastRead, readConnector } from '$lib/connectors.svelte';
	import { relativeAge } from '$lib/cryptoNews';
	import { forgetInfoPortageAccount, infoPortageState, saveInfoPortageAccount, testInfoPortageAccount } from '$lib/infoportage.svelte';
	import { connectLuccaAccount, forgetLuccaAccount, luccaState } from '$lib/lucca.svelte';
	import { connectSwileAccount, forgetSwileAccount, swileState } from '$lib/swile.svelte';
	import { connectWawashiAccount, forgetWawashiAccount, wawashiState } from '$lib/wawashi.svelte';
	import { normalisePhone } from '$lib/wawashi';
	import { portageState } from '$lib/portage.svelte';
	import { formatEUR } from '$lib/sensitiveFormat';
	import { formatDateShort } from '$lib/format';
	import { showSuccess } from '$lib/ui.svelte';
	import BankLogo from './BankLogo.svelte';

	/**
	 * One account of the Portage module (#309): what it reads and what the app keeps, then its
	 * sign-in form, or once connected its last read, « Lire maintenant » and « Oublier ». The forms
	 * and their rules are the ones of the former options sections.
	 */

	const meta = $derived(connectorMeta(connectorUi.id));
	const on = $derived(isConnected(connectorUi.id));
	const result = $derived(connectorUi.results[connectorUi.id]);
	const reading = $derived(result?.state === 'run');
	const busy = $derived(connectorUi.id === 'infoportage' ? infoPortageState.busy : connectorUi.id === 'swile' ? swileState.busy : connectorUi.id === 'wawashi' ? wawashiState.busy : luccaState.busy);
	const error = $derived(connectorUi.id === 'infoportage' ? infoPortageState.error : connectorUi.id === 'swile' ? swileState.error : connectorUi.id === 'wawashi' ? wawashiState.error : luccaState.error);
	const KIND_LABEL = { paie: 'Fiche de paie', compte: 'Compte d’activité', ndf: 'Note de frais' } as const;

	let login = $state('');
	let password = $state('');
	let code = $state('');
	let phone = $state('');
	let pin = $state('');

	const ready = $derived.by(() => {
		if (connectorUi.id === 'infoportage') return !!login.trim() && !!password;
		if (connectorUi.id === 'swile') return !!login.trim() && !!password && (!swileState.mfa || /^\d{6}$/.test(code.trim()));
		if (connectorUi.id === 'wawashi') return !!normalisePhone(phone) && /^\d{4}$/.test(pin);
		return /^[^\s@]+@[^\s@]+$/.test(login.trim()) && !!password;
	});

	async function connect(e: SubmitEvent) {
		e.preventDefault();
		if (!ready) return;
		const id = connectorUi.id;
		let ok = false;
		if (id === 'infoportage') ok = await saveInfoPortageAccount(login, password);
		else if (id === 'swile') {
			const r = await connectSwileAccount(login.trim(), password, swileState.mfa ? code.trim() : undefined);
			if (r === 'mfa') return;
			code = '';
			ok = r === 'ok';
		} else if (id === 'wawashi') ok = await connectWawashiAccount(phone.trim(), pin);
		else ok = await connectLuccaAccount(login.trim(), password);
		password = '';
		pin = '';
		if (!ok) return;
		login = '';
		phone = '';
		showSuccess(`${meta.name} connecté : rangé dans le trousseau du système`);
		if (id !== 'infoportage') void readConnector(id);
	}

	async function test() {
		if (await testInfoPortageAccount()) showSuccess('Connexion au portail InfoPortage réussie');
	}

	async function forget() {
		const id = connectorUi.id;
		if (id === 'infoportage') await forgetInfoPortageAccount();
		else if (id === 'swile') await forgetSwileAccount();
		else if (id === 'wawashi') await forgetWawashiAccount();
		else await forgetLuccaAccount();
		delete connectorUi.results[id];
	}
</script>

<div class="overlay fixed inset-0 z-50 flex items-center justify-center p-4" role="presentation" onclick={(e) => e.target === e.currentTarget && closeConnector()}>
	<div class="panel max-h-[90vh] w-full max-w-[460px] overflow-y-auto rounded-xl border p-5" role="dialog" aria-modal="true" aria-labelledby="connector-title" use:modal={{ onEscape: closeConnector }}>
		<button type="button" class="close" aria-label="Fermer" onclick={closeConnector}>×</button>
		<div class="flex items-center gap-3">
			<BankLogo name={meta.name} size={40} />
			<div class="min-w-0">
				<h2 id="connector-title" class="serif text-xl">{meta.name}</h2>
				<p class="meta-xs">{meta.brings}</p>
			</div>
		</div>

		{#if on}
			<div class="state mt-4">
				<p class="flex items-center gap-2 text-[13px]"><span class="dot" class:warn={result?.state === 'error'} aria-hidden="true"></span>Connecté{#if lastRead(connectorUi.id)}<span>&nbsp;· lu {relativeAge(lastRead(connectorUi.id)!)}</span>{/if}</p>
				{#if result && result.state !== 'run'}<p class="meta-xs mt-1" style={result.state === 'error' ? 'color: var(--amber);' : ''}>Dernière lecture : {result.text}</p>{/if}
				{#if connectorUi.id === 'infoportage' && infoPortageState.status?.month}
					{@const st = infoPortageState.status}
					<ul class="mt-2 flex flex-wrap gap-1.5">
						{#each ['paie', 'compte', 'ndf'] as const as k (k)}
							{@const missing = st.missing.includes(k)}
							<li class="pill" class:warn={missing}>{KIND_LABEL[k]} {missing ? 'manque' : '✓'}</li>
						{/each}
					</ul>
				{:else if connectorUi.id === 'swile' && portageState.data.swileSync?.wallets.length}
					<ul class="mt-2 space-y-1 text-[13px]">
						{#each portageState.data.swileSync.wallets as w, i (i)}
							<li class="flex items-baseline justify-between gap-3"><span class="min-w-0 truncate">{w.label}{#if w.expireOn} <span class="meta-xs">· jusqu’au {formatDateShort(w.expireOn.slice(0, 10))}</span>{/if}</span><span class="tabular">{formatEUR(w.balance)}</span></li>
						{/each}
					</ul>
				{/if}
			</div>
			<div class="mt-4 flex flex-wrap items-center gap-2">
				<button type="button" class="btn btn-primary btn-sm" disabled={reading || busy} onclick={() => void readConnector(connectorUi.id)}>{reading ? 'Lecture…' : 'Lire maintenant'}</button>
				{#if connectorUi.id === 'infoportage'}<button type="button" class="btn btn-ghost btn-sm" disabled={busy} onclick={() => void test()}>{busy ? 'Connexion…' : 'Tester la connexion'}</button>{/if}
				<span class="min-w-0 flex-1"></span>
				<button type="button" class="danger meta-xs" disabled={busy || reading} title="Retire la session du trousseau ; les données déjà lues restent" onclick={() => void forget()}>Oublier</button>
			</div>
		{:else}
			<form class="mt-4 flex flex-col gap-2" onsubmit={connect} aria-label="Connexion {meta.name}">
				{#if connectorUi.id === 'wawashi'}
					<input type="tel" class="input-surface tabular !py-1 text-[13px]" placeholder="Portable (06 12 34 56 78)" autocomplete="off" aria-label="Numéro de portable Wawashi" bind:value={phone} data-autofocus />
					<input type="password" inputmode="numeric" maxlength="4" class="input-surface tabular !py-1 text-[13px]" placeholder="Code à 4 chiffres" autocomplete="off" aria-label="Code Wawashi à 4 chiffres" bind:value={pin} />
				{:else}
					<input type={connectorUi.id === 'infoportage' ? 'text' : 'email'} class="input-surface !py-1 text-[13px]" placeholder={connectorUi.id === 'infoportage' ? 'Identifiant' : 'Adresse e-mail'} autocomplete="off" autocapitalize="none" aria-label="Identifiant {meta.name}" bind:value={login} disabled={!!swileState.mfa && connectorUi.id === 'swile'} data-autofocus />
					<input type="password" class="input-surface !py-1 text-[13px]" placeholder="Mot de passe" autocomplete="off" aria-label="Mot de passe {meta.name}" bind:value={password} disabled={!!swileState.mfa && connectorUi.id === 'swile'} />
					{#if connectorUi.id === 'swile' && swileState.mfa}
						<p class="meta-xs">Code à 6 chiffres envoyé à {swileState.mfa}</p>
						<input type="text" inputmode="numeric" maxlength="6" class="input-surface tabular !py-1 text-center text-[16px] tracking-[0.3em]" placeholder="000000" autocomplete="one-time-code" aria-label="Code reçu par e-mail" bind:value={code} />
					{/if}
				{/if}
				<div class="flex items-center gap-2">
					{#if connectorUi.id === 'swile' && swileState.mfa}<button type="button" class="btn btn-ghost btn-sm" onclick={() => { swileState.mfa = null; code = ''; }}>Annuler</button>{/if}
					<span class="min-w-0 flex-1"></span>
					<button type="submit" class="btn btn-primary btn-sm" disabled={busy || !ready}>{busy ? 'Connexion…' : connectorUi.id === 'swile' && swileState.mfa ? 'Valider le code' : 'Connecter'}</button>
				</div>
			</form>
		{/if}
		{#if error}<p class="meta-xs mt-3" style="color: var(--amber);" role="alert">{error}</p>{/if}
		<p class="keeps meta-xs mt-4"><span aria-hidden="true">🔒</span> {meta.keeps}</p>
	</div>
</div>

<style>
	.overlay {
		background-color: rgba(0, 0, 0, 0.45);
		backdrop-filter: blur(2px);
	}
	.panel {
		position: relative;
		border-color: var(--hairline);
		background-color: var(--surface);
		box-shadow: var(--shadow-soft);
	}
	.close {
		position: absolute;
		top: 0.6rem;
		right: 0.8rem;
		font-size: 20px;
		line-height: 1;
		color: var(--text-secondary);
		cursor: pointer;
	}
	.close:hover {
		color: var(--text);
	}
	.state {
		padding: 0.75rem;
		border-radius: 10px;
		background-color: var(--surface-2);
	}
	.dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background-color: var(--accent);
	}
	.dot.warn {
		background-color: var(--amber);
	}
	.pill {
		padding: 0.1rem 0.5rem;
		border: 1px solid var(--hairline);
		border-radius: 999px;
		font-size: 11px;
		background-color: var(--surface);
	}
	.pill.warn {
		color: var(--amber);
		border-color: var(--amber);
	}
	.keeps {
		padding-top: 0.75rem;
		border-top: 1px solid var(--border-subtle);
	}
	.danger {
		cursor: pointer;
		color: var(--text-secondary);
	}
	.danger:hover:not(:disabled) {
		color: var(--debit, var(--amber));
		text-decoration: underline;
	}
</style>
