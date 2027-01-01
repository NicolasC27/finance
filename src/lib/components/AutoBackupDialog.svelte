<script lang="ts">
	import { uiState, showToast, showSuccess } from '$lib/ui.svelte';
	import { autoBackupState, enableAutoBackup, disableAutoBackup, loadCloudBackup, pushCloudNow, resumeAutoBackup, restorePendingEncrypted, setCloudTarget, testCloudRestore, type RestoreCheck } from '$lib/autoBackup.svelte';
	import { formatDate } from '$lib/format';
	import { modal } from '$lib/actions/modal';
	import { todayIso } from '$lib/rangeCalendar';
	import { downloadOperationsCsv, downloadRescueWorkbook } from '$lib/rescueExport.svelte';

	/** Encrypted auto-backup settings (opened from the palette or the menu). */
	let checkPass = $state('');
	let checking = $state(false);
	let check = $state<RestoreCheck | null>(null);
	async function runCheck() {
		checking = true;
		check = await testCloudRestore(checkPass);
		checkPass = '';
		checking = false;
	}
	let remote = $state('');
	let folder = $state('Budget');
	$effect(() => {
		if (uiState.backupDialogOpen && !autoBackupState.cloud.loaded) void loadCloudBackup();
	});
	$effect(() => {
		if (!remote && autoBackupState.cloud.remotes.length) remote = autoBackupState.cloud.remotes[0]!;
	});
	const cloudTarget = $derived(`${remote}${folder.trim().replace(/^\/+|\/+$/g, '')}`);
	let exporting = $state(false);
	async function workbook() {
		exporting = true;
		try {
			const n = await downloadRescueWorkbook();
			showSuccess(`Classeur vivant téléchargé : ${n} opérations`);
		} catch (e) {
			showToast(`Classeur impossible : ${e instanceof Error ? e.message : String(e)}`);
		} finally {
			exporting = false;
		}
	}
	let passphrase = $state('');
	let confirm = $state('');
	let busy = $state(false);
	let error = $state('');

	function close() {
		uiState.backupDialogOpen = false;
		autoBackupState.pendingRestore = null;
		restorePass = '';
		restoreError = '';
	}

	// Restoring an encrypted file: passphrase typed here (masked field)
	let restorePass = $state('');
	let restoreError = $state('');
	async function restore() {
		restoreError = '';
		busy = true;
		const r = await restorePendingEncrypted(restorePass);
		busy = false;
		if (r.error) restoreError = r.error;
	}

	async function enable() {
		error = '';
		if (passphrase !== confirm) {
			error = 'Les deux phrases ne correspondent pas.';
			return;
		}
		busy = true;
		const r = await enableAutoBackup(passphrase);
		busy = false;
		if (!r.ok) {
			error = r.error ?? 'Échec';
			return;
		}
		passphrase = '';
		confirm = '';
		showSuccess(`Sauvegarde automatique activée dans « ${autoBackupState.folderName} »`);
		close();
	}

</script>

{#if uiState.backupDialogOpen}
	<div
		class="palette-backdrop fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]"
		role="presentation"
		onclick={(e) => {
			if (e.target === e.currentTarget) close();
		}}
	>
		<div class="palette-panel w-full max-w-lg overflow-hidden rounded-2xl border" style="border-color: var(--border); background-color: var(--surface);" role="dialog" aria-modal="true" aria-label="Sauvegarde automatique" tabindex="-1" use:modal={{ onEscape: close }}>
			<div class="flex items-center justify-between gap-3 border-b px-5 py-3" style="border-color: var(--border-subtle);">
				<h2 class="label-xs">Sauvegarde automatique chiffrée</h2>
				<button type="button" class="cursor-pointer text-secondary transition-colors hover:text-[var(--text)]" aria-label="Fermer" onclick={close}>
					<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
				</button>
			</div>

			<div class="space-y-3 px-5 py-4 text-[13px]">
				{#if autoBackupState.pendingRestore}
					<!-- Restoring an encrypted file: the passphrase is never shown in clear -->
					<form
						class="space-y-2"
						onsubmit={(e) => {
							e.preventDefault();
							void restore();
						}}
					>
						<p>
							Restaurer la sauvegarde chiffrée du
							<span class="font-medium">{autoBackupState.pendingRestore.exportedAt ? new Date(autoBackupState.pendingRestore.exportedAt).toLocaleString('fr-FR') : 'date inconnue'}</span>.
							Une copie de l'état actuel est téléchargée avant.
						</p>
						<label class="block">
							<span class="meta-xs">Phrase secrète de la sauvegarde</span>
							<input type="password" class="input-surface mt-1 w-full" bind:value={restorePass} autocomplete="current-password" required data-autofocus />
						</label>
						{#if restoreError}<p style="color: var(--amber);">{restoreError}</p>{/if}
						<div class="flex items-center justify-end gap-2 pt-1">
							<button type="button" class="btn btn-secondary btn-sm" onclick={close}>Annuler</button>
							<button type="submit" class="btn btn-primary btn-sm" disabled={busy || !restorePass}>{busy ? 'Déchiffrement…' : 'Restaurer'}</button>
						</div>
					</form>
				{:else if !autoBackupState.supported}
					<p style="color: var(--amber);">Votre navigateur ne permet pas d'écrire dans un dossier (il faut Chrome, Edge ou Opera). Utilisez « Exporter une sauvegarde » à la main.</p>
				{:else if autoBackupState.enabled}
					<p>
						Active, dans le dossier <span class="font-medium">{autoBackupState.folderName}</span> (fichier <code>budget-sauvegarde.enc.json</code>).
						{#if autoBackupState.lastAt}<span class="text-secondary">Dernière écriture : {new Date(autoBackupState.lastAt).toLocaleTimeString('fr-FR')} le {formatDate(todayIso(new Date(autoBackupState.lastAt)))}.</span>{/if}
					</p>
					{#if autoBackupState.permission !== 'granted'}
						<p style="color: var(--amber);">Le navigateur demande une confirmation après chaque redémarrage pour écrire dans le dossier.</p>
						<button type="button" class="btn btn-accent btn-sm" onclick={() => void resumeAutoBackup()}>Reprendre la sauvegarde</button>
					{/if}
					{#if autoBackupState.error}<p style="color: var(--amber);">Erreur : {autoBackupState.error}</p>{/if}
					<p class="meta-xs">Le fichier est réécrit dès qu'une donnée change (vérification toutes les 30 s et quand vous quittez l'onglet), avec une copie par jour : les 7 dernières sont conservées. Un état vide n'écrase jamais une sauvegarde qui contient des opérations. Chiffrement AES-256 avec votre phrase secrète : sans elle, le fichier est illisible, y compris pour un service de synchronisation.</p>
					<button type="button" class="btn btn-secondary btn-sm" onclick={() => void disableAutoBackup().then(() => showToast('Sauvegarde automatique désactivée'))}>Désactiver</button>
				{:else}
					<p class="text-secondary">Choisissez un dossier (idéalement synchronisé : Drive, Dropbox, OneDrive…) et une phrase secrète. L'app y réécrira une copie chiffrée de toutes vos données à chaque changement.</p>
					<form
						class="space-y-2"
						onsubmit={(e) => {
							e.preventDefault();
							void enable();
						}}
					>
						<label class="block">
							<span class="meta-xs">Phrase secrète (8 caractères minimum, à retenir : elle n'est stockée nulle part)</span>
							<input type="password" class="input-surface mt-1 w-full" bind:value={passphrase} autocomplete="new-password" minlength="8" required />
						</label>
						<label class="block">
							<span class="meta-xs">Confirmation</span>
							<input type="password" class="input-surface mt-1 w-full" bind:value={confirm} autocomplete="new-password" minlength="8" required />
						</label>
						{#if error}<p style="color: var(--amber);">{error}</p>{/if}
						<div class="flex items-center justify-end gap-2 pt-1">
							<button type="button" class="btn btn-secondary btn-sm" onclick={close}>Annuler</button>
							<button type="submit" class="btn btn-primary btn-sm" disabled={busy}>{busy ? 'Activation…' : 'Choisir le dossier et activer'}</button>
						</div>
					</form>
				{/if}
				<div class="border-t pt-3" style="border-color: var(--border-subtle);">
					<p class="label-xs">Copie dans le cloud</p>
					{#if !autoBackupState.cloud.loaded}
						<p class="meta-xs mt-1">Lecture…</p>
					{:else if !autoBackupState.cloud.installed}
						<p class="meta-xs mt-1">Installe rclone (<code>sudo pacman -S rclone</code>) puis relie ton Drive avec <code>rclone config</code> : la sauvegarde chiffrée y sera copiée toute seule.</p>
					{:else if !autoBackupState.cloud.remotes.length}
						<p class="meta-xs mt-1">rclone est installé mais aucun Drive n’est relié : lance <code>rclone config</code> dans un terminal (Google Drive, OneDrive, Dropbox…), puis <button type="button" class="underline" onclick={() => void loadCloudBackup()}>revérifier</button>.</p>
					{:else if !autoBackupState.enabled}
						<p class="meta-xs mt-1">Active d’abord la sauvegarde chiffrée ci-dessus : c’est elle, chiffrée par ta phrase secrète, qui part dans le cloud.</p>
					{:else if autoBackupState.cloud.target}
						<p class="mt-1">Vers <code>{autoBackupState.cloud.target}</code>{#if autoBackupState.cloud.lastAt} · dernière copie {formatDate(autoBackupState.cloud.lastAt.slice(0, 10))} à {autoBackupState.cloud.lastAt.slice(11, 16)} (UTC){/if}</p>
						<p class="meta-xs">Le fichier à jour plus une copie par jour (7 gardées), toujours chiffrés. Au plus toutes les 15 minutes.</p>
						<div class="mt-2 flex flex-wrap gap-2">
							<button type="button" class="btn btn-secondary btn-sm" disabled={autoBackupState.cloud.busy} onclick={() => void pushCloudNow()}>{autoBackupState.cloud.busy ? 'Envoi…' : 'Envoyer maintenant'}</button>
							<button type="button" class="btn btn-ghost btn-sm" disabled={autoBackupState.cloud.busy} onclick={() => void setCloudTarget(null)}>Arrêter la copie</button>
						</div>
						<div class="mt-2 flex flex-wrap items-center gap-2">
							<input type="password" class="input-surface w-48 !py-1 text-xs" bind:value={checkPass} autocomplete="off" placeholder="Phrase secrète (facultatif)" aria-label="Phrase secrète, pour vérifier que tu t’en souviens" />
							<button type="button" class="btn btn-secondary btn-sm" disabled={checking} onclick={() => void runCheck()}>{checking ? 'Vérification…' : 'Tester la restauration'}</button>
						</div>
						{#if check}
							{#if check.ok}
								<p class="meta-xs mt-1">✓ La copie du cloud se relit : sauvegarde du {formatDate((check.exportedAt ?? '').slice(0, 10))}, {check.operations} opérations, {check.keys} jeux de données. Rien n’a été restauré.{#if check.passphrase === true} Ta phrase secrète l’ouvre aussi.{:else if check.passphrase === false} <span style="color: var(--amber);">La phrase tapée ne l’ouvre pas : retrouve la bonne avant d’en avoir besoin.</span>{/if}</p>
							{:else}
								<p class="meta-xs mt-1" style="color: var(--amber);" role="alert">{check.error}</p>
							{/if}
						{/if}
					{:else}
						<p class="meta-xs mt-1">La sauvegarde chiffrée sera aussi copiée sur ton Drive (fichier à jour + 7 jours).</p>
						<div class="mt-2 flex flex-wrap items-center gap-2">
							<select class="input-surface !py-1 text-xs" bind:value={remote} aria-label="Drive relié à rclone">
								{#each autoBackupState.cloud.remotes as r (r)}<option value={r}>{r}</option>{/each}
							</select>
							<input type="text" class="input-surface w-32 !py-1 text-xs" bind:value={folder} aria-label="Dossier sur le Drive" placeholder="Budget" />
							<button type="button" class="btn btn-primary btn-sm" disabled={autoBackupState.cloud.busy || !remote} onclick={() => void setCloudTarget(cloudTarget)}>Activer</button>
						</div>
					{/if}
					{#if autoBackupState.cloud.error}<p class="meta-xs mt-1" style="color: var(--amber);" role="alert">{autoBackupState.cloud.error}</p>{/if}
				</div>
				<div class="border-t pt-3" style="border-color: var(--border-subtle);">
					<p class="label-xs">Secours sans l’app</p>
					<p class="meta-xs mt-1">Un classeur Excel qui calcule tout seul, même sans l’app : tableau de bord avec choix du mois et graphiques, 36 mois en carte de chaleur, simulateur, toutes les opérations (une ligne ajoutée compte aussitôt), paies, notes de frais, santé. Il n’est pas chiffré : range-le dans un endroit sûr.</p>
					<div class="mt-2 flex flex-wrap gap-2">
						<button type="button" class="btn btn-secondary btn-sm" disabled={exporting} onclick={() => void workbook()}>{exporting ? 'Préparation…' : 'Classeur vivant (.xlsx)'}</button>
						<button type="button" class="btn btn-ghost btn-sm" onclick={() => showSuccess(`CSV téléchargé : ${downloadOperationsCsv()} opérations`)}>Opérations (.csv)</button>
					</div>
				</div>
			</div>
		</div>
	</div>
{/if}

<style>
	.palette-backdrop {
		background-color: color-mix(in srgb, var(--bg) 60%, transparent);
		backdrop-filter: blur(6px);
	}
</style>
