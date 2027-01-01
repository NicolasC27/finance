<script lang="ts">
	import { failuresOf, lastRunText } from '$lib/autoRefresh';
	import { autoRefreshState, refreshNow, refreshedSources, setAutoRefresh, setRefreshNotifications } from '$lib/autoRefresh.svelte';
	import { isPrivate } from '$lib/format';
	import Switch from './Switch.svelte';

	/**
	 * Réglages › Connexions › Mise à jour automatique (#473): the switch of the 30-minute cycle, the
	 * opt-in notifications (the browser is asked only from this switch; a refusal is said with what to
	 * do), one line for the last run and what it brought with « Mettre à jour maintenant », and the two
	 * limits said plainly: the app must be open in a tab, the bank is read every 6 hours at best. On a
	 * test app one more line says why nothing runs by itself there.
	 */
	let tried = $state(false);

	const sources = $derived(refreshedSources());
	const notifying = $derived(autoRefreshState.notify && autoRefreshState.permission === 'granted');
	const blocked = $derived.by(() => {
		if (!tried && !autoRefreshState.notify) return '';
		if (autoRefreshState.permission === 'denied') return 'Le navigateur bloque les notifications de ce site : autorise-les depuis le cadenas de la barre d’adresse, puis réactive ici.';
		if (autoRefreshState.permission === 'unsupported') return 'Ce navigateur ne sait pas afficher de notifications.';
		if (autoRefreshState.permission === 'default') return 'Autorisation non donnée : réactive et accepte la demande du navigateur.';
		return '';
	});
	const last = $derived(autoRefreshState.last);
	const line = $derived.by(() => {
		if (autoRefreshState.running) return 'Mise à jour en cours…';
		if (last) return `Dernière mise à jour ${lastRunText(last, Date.now(), isPrivate())}`;
		if (!sources.length) return 'Aucun compte relié à relire pour l’instant.';
		if (!autoRefreshState.enabled) return 'Désactivée : chaque page relit ses comptes à son ouverture.';
		if (autoRefreshState.sandbox) return 'App de test : rien ne se lance tout seul ici.';
		if (autoRefreshState.standby) return 'Une autre fenêtre de l’app fait les mises à jour.';
		return 'Première mise à jour dans la minute.';
	});
	const paces = $derived(
		`Toutes les 30 min : InfoPortage et Kraken (cours, soldes, mouvements). Swile, Wawashi, Lucca et la banque : dès que leur dernière lecture a plus de 6 h. Linky et Gazpar : une fois par jour. Météo, Miele et Maison gardent leur propre rythme ; ameli et Interépargne arrivent par le navigateur.\nRelus ici : ${sources.length ? sources.join(', ') : 'aucun compte relié'}.`
	);

	async function switchNotifications(on: boolean) {
		tried = on;
		await setRefreshNotifications(on);
	}
</script>

<div class="mt-3">
	<div class="flex items-center justify-between gap-3">
		<span id="settings-auto-refresh" title={paces}>Mise à jour automatique <span class="meta-xs">toutes les 30 min</span></span>
		<Switch checked={autoRefreshState.enabled} labelledby="settings-auto-refresh" onchange={setAutoRefresh} />
	</div>
	<div class="mt-2 flex items-center justify-between gap-3">
		<span
			id="settings-refresh-notify"
			title="Une seule notification par mise à jour, seulement s’il y a du nouveau : opérations, crédit reçu, compte à reconnecter. Elle s’enrichit tant que tu ne l’as pas vue ; quand tu regardes l’app, un message en bas d’écran la remplace. En mode discret, aucun montant."
			>Notifications <span class="meta-xs">quand il y a du nouveau</span></span
		>
		<Switch checked={notifying} labelledby="settings-refresh-notify" onchange={(on) => void switchNotifications(on)} />
	</div>
	{#if blocked}<p class="meta-xs mt-1" style="color: var(--amber);" role="status">{blocked}</p>{/if}
	<div class="mt-2 flex items-center justify-between gap-3">
		<p class="meta-xs min-w-0" title={last ? failuresOf(last.outcomes) || undefined : undefined} aria-live="polite">{line}</p>
		<button type="button" class="btn btn-secondary btn-sm shrink-0" disabled={autoRefreshState.running} title="Relit tout de suite chaque compte relié ; la banque seulement si sa dernière lecture a plus de 6 h" onclick={() => void refreshNow()}>Mettre à jour maintenant</button>
	</div>
	{#if autoRefreshState.sandbox}<p class="meta-xs mt-1">App de test : une mise à jour lirait tes vrais comptes dans les données de démo. Rien d’automatique ici ; le bouton relit tout sauf la banque.</p>{/if}
	<p class="meta-xs mt-1">Tourne tant que l’app est ouverte dans un onglet : onglet fermé, rien ne se met à jour. La banque suit à son rythme : 4 lectures par jour sans toi, donc toutes les 6 h.</p>
</div>
