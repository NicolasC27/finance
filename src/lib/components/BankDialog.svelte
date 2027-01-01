<script lang="ts">
	import { modal } from '$lib/actions/modal';
	import { bankState, bankUi, closeBankDialog, connectBank, disconnectBank, finishBankByUrl, forgetBankApp, loadBanks, saveBankApp, sessionValid, syncBank } from '$lib/bank.svelte';
	import { consentShare, daysLeft, looksLikeReturn, maskIban, sessionBalance } from '$lib/bankApi';
	import { accountCheck } from '$lib/bankCheck.svelte';
	import { formatDate } from '$lib/format';
	import { merchantLogo } from '$lib/merchantLogos';
	import { formatEUR } from '$lib/sensitiveFormat';
	import { navigate } from '$lib/router.svelte';
	import { showSuccess, uiState } from '$lib/ui.svelte';
	import BankLogo from './BankLogo.svelte';
	import AlmaView from './AlmaView.svelte';

	/**
	 * Bank dialog (#307), three views:
	 * - 'bank': one connected bank, its accounts and balances, consent, reconnect / read a year / disconnect;
	 * - 'add': choose a bank → validate at the bank (new tab) → done. The bank comes back on an https
	 *   page the local server cannot answer: its address is pasted with Ctrl+V anywhere in the dialog;
	 * - 'setup': first registration of the Enable Banking application (id + private key).
	 */

	const redirect = typeof window === 'undefined' ? '' : `https://${window.location.host}/__bank/callback`;
	const session = $derived(bankState.sessions.find((s) => s.aspsp === bankUi.aspsp) ?? null);
	const added = $derived(bankState.sessions.find((s) => s.aspsp === bankUi.added) ?? null);
	const step = $derived(bankUi.added ? 3 : bankState.waiting ? 2 : 1);

	let query = $state('');
	let backUrl = $state('');
	let back = $state(false);
	let appId = $state('');
	let privateKey = $state('');
	let keyName = $state('');

	$effect(() => {
		if (bankUi.view === 'add' && bankState.app && !bankState.banks.length && !bankState.busy && !bankState.error) void loadBanks();
	});

	/** Banks most French people have, first in the grid before any search (one tile per brand). */
	const POPULAR = ['boursorama', 'credit mutuel', 'bnp paribas', 'societe generale', 'la banque postale', 'lcl', 'credit agricole', 'caisse d', 'revolut', 'paypal', 'fortuneo', 'hello bank', 'n26', 'cic', 'banque populaire', 'qonto'];
	const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
	const brandOf = (b: string) => merchantLogo(b)?.name ?? POPULAR.find((p) => fold(b).startsWith(p)) ?? b;
	/** Words shared by all the names of a brand: « Crédit Agricole Alpes Provence », « Crédit Agricole Brie Picardie » → « Crédit Agricole ». */
	function commonWords(names: string[]): string {
		const words = names[0]!.split(' ');
		let n = words.length;
		for (const name of names.slice(1)) {
			const other = name.split(' ');
			let i = 0;
			while (i < n && fold(other[i] ?? '') === fold(words[i]!)) i++;
			n = i;
		}
		return n ? words.slice(0, n).join(' ') : names[0]!;
	}

	/**
	 * Tiles of the grid. Before any search: connected banks, then the common ones, one tile per brand;
	 * a brand with regional banks (Crédit Agricole, Caisse d'Epargne…) opens their list instead.
	 */
	const shown = $derived.by((): { name: string; label: string; count: number }[] => {
		const q = fold(query.trim());
		if (q) return bankState.banks.filter((b) => fold(b).includes(q)).slice(0, 30).map((b) => ({ name: b, label: b, count: 1 }));
		const rank = (b: string) => {
			if (bankState.sessions.some((x) => x.aspsp === b)) return -1;
			const i = POPULAR.findIndex((p) => fold(b).startsWith(p));
			return i < 0 ? POPULAR.length + (merchantLogo(b) ? 0 : 1) : i;
		};
		const groups = new Map<string, string[]>();
		for (const b of [...bankState.banks].sort((x, y) => rank(x) - rank(y) || x.localeCompare(y, 'fr'))) {
			const key = bankState.sessions.some((x) => x.aspsp === b) ? `connected:${b}` : brandOf(b);
			groups.set(key, [...(groups.get(key) ?? []), b]);
		}
		return [...groups.values()].slice(0, 12).map((names) => ({ name: names[0]!, label: names.length > 1 ? commonWords(names) : names[0]!, count: names.length }));
	});

	function pickTile(t: { name: string; label: string; count: number }) {
		if (t.count > 1) query = t.label;
		else start(t.name);
	}

	function start(aspsp: string) {
		bankUi.aspsp = aspsp;
		bankUi.view = 'add';
		back = false;
		backUrl = '';
		void connectBank(aspsp);
	}

	async function finish(url: string) {
		const target = bankUi.aspsp;
		if (!(await finishBankByUrl(url))) return;
		backUrl = '';
		bankUi.added = target || bankState.sessions.at(-1)?.aspsp || '';
	}

	function onPaste(e: ClipboardEvent) {
		if (!bankUi.open || bankUi.view !== 'add' || !bankState.waiting || bankState.busy) return;
		const text = e.clipboardData?.getData('text')?.trim() ?? '';
		if (!looksLikeReturn(text)) return;
		e.preventDefault();
		backUrl = text;
		void finish(text);
	}

	async function readNow(full = false) {
		if ((await syncBank(full)) === null) return;
		closeBankDialog();
		uiState.importPanelOpen = false;
		navigate('/transactions');
	}

	async function pickKey(e: Event) {
		const file = (e.target as HTMLInputElement).files?.[0];
		if (!file) return;
		privateKey = await file.text();
		keyName = file.name;
		(e.target as HTMLInputElement).value = '';
	}

	async function save() {
		if (!(await saveBankApp(appId, privateKey))) return;
		privateKey = '';
		keyName = '';
		showSuccess('Application Enable Banking enregistrée dans le trousseau');
		bankUi.view = 'add';
	}

	async function disconnect(aspsp: string) {
		await disconnectBank(aspsp);
		if (!bankState.error) closeBankDialog();
	}

	/** « Oublier l'application » asks first: it erases the key and closes every bank at once (#436). */
	let confirmForget = $state(false);
	$effect(() => {
		void bankUi.view;
		confirmForget = false;
	});
	async function forget() {
		confirmForget = false;
		await forgetBankApp();
		if (!bankState.error) closeBankDialog();
	}
</script>

<svelte:window onpaste={onPaste} onfocus={() => (back = bankState.waiting)} />

<div class="bank-overlay fixed inset-0 z-50 flex items-center justify-center p-4" role="presentation" onclick={(e) => e.target === e.currentTarget && closeBankDialog()}>
	<div class="bank-panel max-h-[90vh] w-full max-w-[520px] overflow-y-auto rounded-xl border p-5" role="dialog" aria-modal="true" aria-labelledby="bank-dialog-title" use:modal={{ onEscape: closeBankDialog }}>
		<button type="button" class="close" aria-label="Fermer" onclick={closeBankDialog}>×</button>

		{#if bankUi.view === 'bank' && session}
			{@const left = daysLeft(session.validUntil)}
			{@const valid = sessionValid(session)}
			{@const total = sessionBalance(session, bankState.mark)}
			<div class="flex items-center gap-3">
				<BankLogo name={session.aspsp} size={40} share={consentShare(session.validUntil)} warn={!valid || left <= 14} />
				<div class="min-w-0">
					<h2 id="bank-dialog-title" class="serif truncate text-xl">{session.aspsp}</h2>
					<p class="meta-xs" style={!valid || left <= 14 ? 'color: var(--amber);' : ''}>{!valid ? 'Accès expiré : reconnecte-toi pour lire de nouveau' : `Accès jusqu’au ${formatDate(session.validUntil.slice(0, 10))}${left <= 14 ? ` · plus que ${left} j` : ''}`}</p>
				</div>
				<span class="min-w-0 flex-1"></span>
				{#if total !== null && session.accounts.length > 1}<span class="amount-md tabular shrink-0">{formatEUR(total)}</span>{/if}
			</div>
			<ul class="mt-4 divide-y divide-[var(--border-subtle)] border-y" style="border-color: var(--border-subtle);">
				{#each session.accounts as a (a.uid)}
					{@const bal = bankState.mark?.balances?.[a.uid]}
					{@const check = accountCheck(a, session.aspsp)}
					<li class="flex items-baseline justify-between gap-3 py-2">
						<span class="min-w-0 truncate text-[13px]">{a.name ?? 'Compte'} <span class="meta-xs tabular">{maskIban(a.iban)}</span></span>
						<span class="tabular shrink-0" title={bal?.date ? `Solde du ${formatDate(bal.date)}` : undefined}>{typeof bal?.balance === 'number' ? formatEUR(bal.balance) : '—'}{#if check}{' '}<span class="text-[12px]" style="color: {check.gap ? 'var(--amber)' : 'var(--gain)'};" title="{check.day ? `Au ${formatDate(check.day)} : ` : ''}banque {formatEUR(check.bank)}, app {formatEUR(check.app)}{check.gap ? ' : une opération manque ou est en double' : ''}">{check.gap ? `écart ${formatEUR(Math.abs(check.gap))}` : '✓'}</span>{/if}</span>
					</li>
				{/each}
			</ul>
			<div class="mt-4 flex flex-wrap items-center gap-2">
				{#if valid}
					<button type="button" class="btn btn-primary btn-sm" disabled={bankState.busy} onclick={() => void readNow()}>{bankState.busy ? 'Lecture…' : 'Récupérer maintenant'}</button>
					<button type="button" class="btn btn-ghost btn-sm" disabled={bankState.busy} title="Relit les 12 derniers mois (selon ce que la banque garde) : les opérations déjà là sont reconnues" onclick={() => void readNow(true)}>Relire 1 an</button>
				{/if}
				{#if !valid || left <= 30}
					<button type="button" class="btn btn-sm {valid ? 'btn-ghost' : 'btn-primary'}" disabled={bankState.busy} onclick={() => start(session.aspsp)}>Reconnecter</button>
				{/if}
				<span class="min-w-0 flex-1"></span>
				<button type="button" class="danger meta-xs" disabled={bankState.busy} title="Ferme l’accès côté banque ; les opérations déjà importées restent" onclick={() => void disconnect(session.aspsp)}>Déconnecter</button>
			</div>
		{:else if bankUi.view === 'alma'}
			<AlmaView />
		{:else if bankUi.view === 'add'}
			<h2 id="bank-dialog-title" class="serif text-xl">{bankUi.aspsp && step > 1 ? bankUi.aspsp : 'Ajouter une banque'}</h2>
			<ol class="steps mt-2" aria-label="Étapes">
				{#each ['Banque', 'Validation', 'Fini'] as label, i (label)}
					<li class:done={step > i + 1} class:current={step === i + 1}><span class="dot" aria-hidden="true">{step > i + 1 ? '✓' : i + 1}</span>{label}</li>
				{/each}
			</ol>

			{#if step === 1}
				<input type="search" class="input-surface mt-4 w-full" bind:value={query} placeholder="Cherche ta banque…" aria-label="Chercher une banque" autocomplete="off" data-autofocus />
				<div class="mt-3 grid grid-cols-3 gap-2">
					{#each shown as t (t.name)}
						{@const on = t.count === 1 && bankState.sessions.some((s) => s.aspsp === t.name)}
						<button type="button" class="bank-tile" disabled={bankState.busy} title={t.count > 1 ? `${t.count} banques ${t.label}` : on ? `${t.name} · déjà connectée : reconnecter` : t.name} onclick={() => pickTile(t)}>
							<BankLogo name={t.name} size={28} />
							<span class="line-clamp-2 text-center text-[11px] leading-tight">{t.label}</span>
							{#if t.count > 1}<span class="meta-xs -mt-1 text-[10px]">{t.count} banques ›</span>{/if}
							{#if on}<span class="badge" aria-label="connectée">✓</span>{/if}
						</button>
					{:else}
						<p class="meta-xs col-span-3">{bankState.busy ? 'Liste des banques…' : query ? 'Aucune banque à ce nom' : 'Aucune banque'}</p>
					{/each}
				</div>
				{#if !query && bankState.banks.length > shown.length}<p class="meta-xs mt-2">{bankState.banks.length} banques : tape le nom pour les autres.</p>{/if}
			{:else if step === 2}
				<div class="wait mt-4" class:back>
					<BankLogo name={bankUi.aspsp} size={44} />
					{#if back}
						<p class="mt-3 text-[15px] font-medium">Colle l’adresse maintenant</p>
						<p class="meta-xs mt-1"><kbd>Ctrl</kbd> + <kbd>V</kbd> n’importe où ici : la connexion se finit toute seule.</p>
					{:else}
						<p class="mt-3 text-[15px] font-medium">Valide sur la page de ta banque</p>
						<p class="meta-xs mt-1">Elle s’est ouverte dans un nouvel onglet. À la fin, elle affiche une page d’erreur <span class="tabular">https://localhost…</span> : c’est normal. Copie son adresse (<kbd>Ctrl</kbd> + <kbd>L</kbd>, <kbd>Ctrl</kbd> + <kbd>C</kbd>), reviens ici et fais <kbd>Ctrl</kbd> + <kbd>V</kbd>.</p>
					{/if}
				</div>
				<form class="mt-3 flex items-center gap-2" onsubmit={(e) => { e.preventDefault(); void finish(backUrl); }}>
					<input type="text" class="input-surface min-w-0 flex-1 !py-1 text-xs" bind:value={backUrl} placeholder="ou colle l’adresse ici" aria-label="Adresse de retour de la banque" autocomplete="off" />
					<button type="submit" class="btn btn-primary btn-sm" disabled={bankState.busy || !looksLikeReturn(backUrl)}>{bankState.busy ? '…' : 'Valider'}</button>
				</form>
				<button type="button" class="meta-xs mt-2 cursor-pointer underline-offset-2 hover:underline" onclick={() => (bankState.waiting = false)}>← Choisir une autre banque</button>
			{:else}
				<div class="wait mt-4">
					<span class="ok" aria-hidden="true">✓</span>
					<p class="mt-2 text-[15px] font-medium">{bankUi.added} est connectée</p>
					<p class="meta-xs mt-1">{added ? `${added.accounts.length} compte${added.accounts.length > 1 ? 's' : ''} · accès jusqu’au ${formatDate(added.validUntil.slice(0, 10))}` : ''}</p>
					{#if added}
						<ul class="mt-2 text-[13px]">
							{#each added.accounts as a (a.uid)}<li>{a.name ?? 'Compte'} <span class="meta-xs tabular">{maskIban(a.iban)}</span></li>{/each}
						</ul>
					{/if}
					<button type="button" class="btn btn-primary btn-sm mt-3" disabled={bankState.busy} data-autofocus onclick={() => void readNow()}>{bankState.busy ? 'Lecture…' : 'Lire ses opérations'}</button>
				</div>
			{/if}
		{:else}
			<h2 id="bank-dialog-title" class="serif text-xl">Connecter ta banque</h2>
			<p class="meta-xs mt-1">Accès officiel des banques (DSP2) via Enable Banking, en lecture seule. Tu te connectes sur la page de ta banque, l’app ne voit jamais ton mot de passe. À faire une fois.</p>
			<ol class="mt-3 list-decimal space-y-1.5 pl-4 text-[13px]">
				<li>Sur <a class="underline" href="https://enablebanking.com/sign-in/" target="_blank" rel="noopener">enablebanking.com</a>, crée une application « Production » (gratuite pour tes propres comptes).</li>
				<li>Adresse de retour : <button type="button" class="tabular cursor-pointer underline" title="Copier" onclick={() => void navigator.clipboard.writeText(redirect).then(() => showSuccess('Adresse de retour copiée'))}>{redirect}</button></li>
				<li>Garde la clé privée (.pem), puis « Link accounts » sur l’application.</li>
			</ol>
			<div class="mt-3 flex flex-col gap-2">
				<input type="text" class="input-surface !py-1 text-xs" bind:value={appId} placeholder="Identifiant de l’application (UUID)" aria-label="Identifiant de l’application Enable Banking" autocomplete="off" spellcheck="false" data-autofocus />
				<div class="flex items-center gap-2">
					<label class="btn btn-ghost btn-sm cursor-pointer">
						{keyName || 'Clé privée (.pem)…'}
						<input type="file" accept=".pem,.key,text/plain" class="hidden" onchange={pickKey} />
					</label>
					<span class="min-w-0 flex-1"></span>
					<button type="button" class="btn btn-primary btn-sm" disabled={bankState.busy || !appId.trim() || !privateKey} onclick={() => void save()}>Enregistrer</button>
				</div>
				<p class="meta-xs">La clé reste dans le trousseau de ton ordinateur, jamais dans le navigateur.</p>
			</div>
		{/if}

		{#if bankState.error && bankUi.view !== 'alma'}<p class="meta-xs mt-3" style="color: var(--amber);" role="alert">{bankState.error}</p>{/if}
		{#if bankState.app && bankUi.view !== 'setup' && bankUi.view !== 'alma'}
			{#if confirmForget}
				<div class="mt-4 rounded-md border p-2.5 text-[12px]" style="border-color: var(--amber);" role="alert" data-bank-forget>
					<p>Oublier l’application déconnecte <b class="font-medium">{bankState.sessions.length > 1 ? `tes ${bankState.sessions.length} banques` : bankState.sessions.length === 1 ? 'ta banque' : 'toutes tes banques'}</b> et efface la clé du trousseau : il faudra recharger le fichier .pem et te reconnecter à chaque banque.</p>
					<div class="mt-2 flex items-center justify-end gap-2">
						<button type="button" class="btn btn-ghost btn-sm" onclick={() => (confirmForget = false)}>Annuler</button>
						<button type="button" class="btn btn-secondary btn-sm" style="color: var(--amber);" disabled={bankState.busy} onclick={() => void forget()}>Oublier et tout déconnecter</button>
					</div>
				</div>
			{:else}
				<button type="button" class="meta-xs mt-4 block cursor-pointer opacity-70 underline-offset-2 hover:underline hover:opacity-100" title="Efface la clé de l’application et déconnecte toutes les banques — une confirmation est demandée" onclick={() => (confirmForget = true)}>Oublier l’application Enable Banking</button>
			{/if}
		{/if}
	</div>
</div>

<style>
	.bank-overlay {
		background-color: rgba(0, 0, 0, 0.45);
		backdrop-filter: blur(2px);
	}
	.bank-panel {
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
	.steps {
		display: flex;
		gap: 1rem;
		font-size: 11px;
		color: var(--text-3, var(--text-secondary));
	}
	.steps li {
		display: flex;
		align-items: center;
		gap: 0.35rem;
	}
	.steps .dot {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 16px;
		height: 16px;
		border-radius: 50%;
		border: 1px solid currentColor;
		font-size: 9px;
	}
	.steps .current {
		color: var(--text);
		font-weight: 500;
	}
	.steps .current .dot {
		border-color: var(--accent);
		background-color: var(--accent);
		color: var(--surface);
	}
	.steps .done {
		color: var(--accent);
	}
	.bank-tile {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.35rem;
		min-width: 0;
		padding: 0.6rem 0.35rem;
		border: 1px solid var(--hairline);
		border-radius: 10px;
		cursor: pointer;
		transition:
			border-color var(--motion-fast, 120ms) ease,
			background-color var(--motion-fast, 120ms) ease;
	}
	.bank-tile:hover:not(:disabled) {
		border-color: var(--accent);
		background-color: var(--accent-soft, var(--surface-2));
	}
	.badge {
		position: absolute;
		top: 4px;
		right: 6px;
		font-size: 10px;
		color: var(--accent);
	}
	.wait {
		display: flex;
		flex-direction: column;
		align-items: center;
		padding: 1.2rem 1rem;
		border-radius: 12px;
		text-align: center;
		background-color: var(--surface-2);
	}
	.wait.back {
		box-shadow: inset 0 0 0 1.5px var(--accent);
		animation: pulse 1.6s ease-in-out infinite;
	}
	@keyframes pulse {
		50% {
			box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--accent) 30%, transparent);
		}
	}
	.ok {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 40px;
		height: 40px;
		border-radius: 50%;
		background-color: var(--accent);
		color: var(--surface);
		font-size: 20px;
	}
	kbd {
		padding: 0 0.3rem;
		border: 1px solid var(--hairline);
		border-radius: 4px;
		font-size: 10px;
		font-family: inherit;
	}
	.danger {
		cursor: pointer;
		color: var(--text-secondary);
	}
	.danger:hover:not(:disabled) {
		color: var(--debit, var(--amber));
		text-decoration: underline;
	}
	@media (prefers-reduced-motion: reduce) {
		.wait.back {
			animation: none;
		}
	}
</style>
