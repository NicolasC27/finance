<script lang="ts">
	import { untrack } from 'svelte';
	import type { CategoryId, Transaction } from '$lib/types';
	import { CATEGORIES, categorize, getCategory, txKey } from '$lib/categories';
	import { budgetState, setOverride } from '$lib/budget.svelte';
	import { getMerchantCategoryMap, getTransactions, previewImport } from '$lib/store.svelte';
	import { accountLabel } from '$lib/accounts.svelte';
	import { merchantLabel } from '$lib/merchant';
	import { signedAmount } from '$lib/data';
	import { formatDate, formatEUR } from '$lib/format';
	import { modal } from '$lib/actions/modal';
	import { showToast } from '$lib/ui.svelte';
	import CategoryMark from '$lib/components/CategoryMark.svelte';
	import { ALERT_FLAGS, FLAG_LABELS, FLAG_PLURALS, FLAG_SHORT, initiallyRefused, reviewLines, type ReviewFlag, type ReviewLine } from '$lib/importReview';
	import { decideImport, importReviewState, setReviewMode, type PendingImport } from '$lib/importReview.svelte';

	/**
	 * Review of an import before it is saved, kept to one dense screen: tabs for what the file brings
	 * (new lines, lines already there with the operation they match, enrichments, lines deleted
	 * earlier), flag filters, one 26 px row per operation. New lines are checked by default except
	 * likely duplicates; « Importer » saves the checked ones and remembers the others as refused.
	 * Keyboard: ↑↓ move, Space checks, Enter imports, Escape cancels.
	 */

	let { pending, waiting }: { pending: PendingImport; waiting: number } = $props();

	type Tab = 'new' | 'known' | 'enriched' | 'blocked';
	type Sort = 'date' | 'amount' | 'flags';
	const SHOWN = 300;
	const FLAG_ORDER: ReviewFlag[] = ['duplicate', 'in-file', 'unusual', 'new-merchant', 'uncategorized'];

	const categoryOf = (tx: Transaction) => categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap());
	const review = untrack(() => pending.review) ?? { preview: untrack(() => previewImport(pending.txs, pending.knownElsewhere)), lines: [] };
	const preview = review.preview;
	const lines = review.lines.length ? review.lines : reviewLines(preview.fresh, getTransactions(), txKey, (tx) => categoryOf(tx) === 'autre');
	const enrichedRows = preview.known.filter((k) => k.enriches);
	const accounts = untrack(() => [...new Set(pending.txs.map((t) => t.account ?? ''))].filter(Boolean));
	const dates = untrack(() => pending.txs.map((t) => t.booking_date).filter(Boolean).sort());
	const flagCounts = FLAG_ORDER.map((f) => ({ flag: f, count: lines.filter((l) => l.flags.includes(f)).length })).filter((f) => f.count > 0);
	const alerts = lines.filter((l) => l.flags.some((f) => ALERT_FLAGS.has(f))).length;

	let tab = $state<Tab>(lines.length ? 'new' : 'known');
	let filter = $state<ReviewFlag | 'all'>('all');
	let sort = $state<Sort>(alerts ? 'flags' : 'date');
	let refused = $state(initiallyRefused(lines));
	let chosen = $state<Record<string, CategoryId>>({});
	let active = $state(0);
	let showAll = $state(false);
	let listEl: HTMLElement | undefined = $state();

	const rank = (l: ReviewLine) => {
		const i = FLAG_ORDER.findIndex((f) => l.flags.includes(f));
		return i < 0 ? FLAG_ORDER.length : i;
	};
	const visible = $derived.by(() => {
		const list = filter === 'all' ? [...lines] : lines.filter((l) => l.flags.includes(filter as ReviewFlag));
		const byDate = (a: ReviewLine, b: ReviewLine) => b.tx.booking_date.localeCompare(a.tx.booking_date);
		if (sort === 'amount') return list.sort((a, b) => Math.abs(signedAmount(b.tx)) - Math.abs(signedAmount(a.tx)));
		if (sort === 'flags') return list.sort((a, b) => rank(a) - rank(b) || byDate(a, b));
		return list.sort(byDate);
	});
	const shown = $derived(showAll ? visible : visible.slice(0, SHOWN));
	const accepted = $derived(lines.filter((l) => !refused.has(l.key)));
	const out = $derived(accepted.reduce((s, l) => s + Math.min(0, signedAmount(l.tx)), 0));
	const inc = $derived(accepted.reduce((s, l) => s + Math.max(0, signedAmount(l.tx)), 0));
	const allVisibleOn = $derived(visible.length > 0 && visible.every((l) => !refused.has(l.key)));
	const duplicatesOn = $derived(lines.filter((l) => l.flags.includes('duplicate') && !refused.has(l.key)).length);

	function setRefused(keys: string[], on: boolean) {
		const next = new Set(refused);
		for (const k of keys) {
			if (on) next.delete(k);
			else next.add(k);
		}
		refused = next;
	}

	function importChecked() {
		for (const [key, category] of Object.entries(chosen)) if (!refused.has(key)) setOverride(key, category);
		decideImport(refused);
	}

	const fileName = untrack(() => pending.fileName);

	function cancel() {
		decideImport(null);
		showToast(`Import annulé : rien n’a été enregistré de ${fileName}`);
	}

	function label(tx: Transaction): string {
		const short = merchantLabel(tx.remittance_information);
		return short.length >= 4 ? short : tx.remittance_information.join(' ');
	}

	const dayFmt = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit' });
	const shortDay = (iso: string) => (iso ? dayFmt.format(new Date(`${iso.slice(0, 10)}T12:00:00`)) : '');

	function flagTitle(l: ReviewLine, f: ReviewFlag): string {
		if (f === 'duplicate' && l.twin) return `Déjà là le ${formatDate(l.twin.booking_date)} : « ${l.twin.remittance_information.join(' ')} »${l.twin.account && l.twin.account !== l.tx.account ? ` (${accountLabel(l.twin.account)})` : ''}`;
		if (f === 'unusual' && l.usual !== null) return `D’habitude ≈ ${formatEUR(l.usual)} chez ce commerçant`;
		return FLAG_LABELS[f];
	}

	function move(delta: number) {
		if (!shown.length) return;
		active = Math.max(0, Math.min(shown.length - 1, active + delta));
		listEl?.querySelector<HTMLElement>(`[data-row="${active}"]`)?.scrollIntoView({ block: 'nearest' });
	}

	function onKeydown(e: KeyboardEvent) {
		const t = e.target as HTMLElement;
		if (t.closest('select')) return;
		if (tab === 'new' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
			e.preventDefault();
			move(e.key === 'ArrowDown' ? 1 : -1);
		} else if (tab === 'new' && e.key === ' ' && !t.closest('button, input, select, label, a') && shown[active]) {
			e.preventDefault();
			const l = shown[active]!;
			setRefused([l.key], refused.has(l.key));
		} else if (e.key === 'Enter' && !t.closest('button')) {
			e.preventDefault();
			importChecked();
		}
	}

	const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;
	const context = [
		accounts.map(accountLabel).join(', ') || 'Compte inconnu',
		dates.length ? `du ${formatDate(dates[0]!)} au ${formatDate(dates.at(-1)!)}` : '',
		`${plural(untrack(() => pending.txs.length), 'ligne')} lue${untrack(() => pending.txs.length) > 1 ? 's' : ''}`,
		preview.knownElsewhere ? `${plural(preview.knownElsewhere, 'déjà connue')} par un relevé` : '',
		preview.quickMatched.size ? `${preview.quickMatched.size} remplace${preview.quickMatched.size > 1 ? 'nt' : ''} une saisie rapide` : ''
	]
		.filter(Boolean)
		.join(' · ');
	const totals = $derived(
		[
			`${accepted.length} / ${lines.length} à importer`,
			out ? formatEUR(out) : '',
			inc ? `+${formatEUR(inc)}` : '',
			refused.size ? `${plural(refused.size, 'refusée')}` : ''
		].filter(Boolean)
	);

	const tabs = (
		[
			['new', 'Nouvelles', lines.length],
			['known', 'Déjà là', preview.known.length],
			['enriched', 'Enrichies', enrichedRows.length],
			['blocked', 'Supprimées avant', preview.blocked.length]
		] as [Tab, string, number][]
	).filter(([id, , n]) => n > 0 || id === 'new');
</script>

{#snippet categoryPicker(key: string, name: string, cls: string)}
	<select
		class="input-surface cursor-pointer !py-0 text-[11px] {cls}"
		value={chosen[key] ?? ''}
		onchange={(e) => {
			const v = e.currentTarget.value as CategoryId | '';
			const { [key]: _, ...rest } = chosen;
			chosen = v ? { ...rest, [key]: v } : rest;
		}}
		aria-label="Catégorie de {name}"
	>
		<option value="">À trier…</option>
		{#each CATEGORIES.filter((c) => c.id !== 'autre') as c (c.id)}<option value={c.id}>{c.label}</option>{/each}
	</select>
{/snippet}

{#snippet flagChips(l: ReviewLine)}
	{#each l.flags as f (f)}
		<span class="flag" class:flag-alert={ALERT_FLAGS.has(f)} title={flagTitle(l, f)}>{FLAG_SHORT[f]}</span>
	{/each}
{/snippet}

{#snippet plainRow(tx: Transaction, other: Transaction | null, note: string)}
	{@const amount = signedAmount(tx)}
	<li class="row text-secondary">
		<span class="tabular w-10 shrink-0">{shortDay(tx.booking_date)}</span>
		<CategoryMark id={categoryOf(other ?? tx)} size={16} title />
		<span class="min-w-0 flex-1 truncate" title={tx.remittance_information.join(' ')}>
			<span style="color: var(--text);">{label(tx)}</span>
			{#if other && other.remittance_information.join(' ') !== tx.remittance_information.join(' ')}<span class="meta-xs"> = {other.remittance_information.join(' ')}</span>{/if}
		</span>
		{#if note}<span class="flag">{note}</span>{/if}
		<span class="tabular w-20 shrink-0 text-right" style={amount > 0 ? 'color: var(--accent);' : 'color: var(--text);'}>{formatEUR(amount)}</span>
	</li>
{/snippet}

<div class="review-overlay fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4" role="presentation">
	<div
		class="review-panel flex max-h-[92vh] w-full max-w-[860px] sm:min-h-[min(380px,80vh)] flex-col overflow-hidden rounded-lg border text-[12px]"
		style="border-color: var(--hairline); background-color: var(--surface);"
		role="dialog"
		aria-modal="true"
		aria-labelledby="import-review-title"
		tabindex="-1"
		onkeydown={onKeydown}
		use:modal={{ onEscape: () => cancel() }}
	>
		<header class="shrink-0 border-b px-4 py-2" style="border-color: var(--border-subtle);">
			<div class="flex items-baseline gap-2">
				<h2 id="import-review-title" class="serif shrink-0 text-lg">Vérifier l’import</h2>
				<span class="meta-xs min-w-0 truncate" title={pending.fileName}>{pending.fileName}</span>
				{#if waiting > 0}<span class="chip chip-muted ml-auto shrink-0">+{waiting} fichier{waiting > 1 ? 's' : ''} ensuite</span>{/if}
			</div>
			<p class="meta-xs mt-0.5 truncate" title={context}>{context}</p>
			{#if pending.note}<p class="meta-xs mt-0.5">{pending.note}</p>{/if}
		</header>

		<div class="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-4 py-1.5" style="border-color: var(--border-subtle);">
			<div class="seg" role="tablist" aria-label="Lignes du fichier">
				{#each tabs as [id, name, n] (id)}
					<button type="button" role="tab" aria-selected={tab === id} class:seg-on={tab === id} onclick={() => { tab = id; active = 0; }}>
						{name} <b class="tabular">{n}</b>
					</button>
				{/each}
			</div>
			{#if tab === 'new' && flagCounts.length}
				<span class="mx-0.5 h-4 w-px" style="background: var(--border-subtle);"></span>
				{#each flagCounts as f (f.flag)}
					<button
						type="button"
						class="chip cursor-pointer {filter === f.flag ? 'chip-accent' : ALERT_FLAGS.has(f.flag) ? 'chip-amber' : 'chip-outline'}"
						aria-pressed={filter === f.flag}
						title="Ne montrer que : {FLAG_PLURALS[f.flag]}"
						onclick={() => { filter = filter === f.flag ? 'all' : f.flag; active = 0; }}
					>
						{f.count} {f.count > 1 ? FLAG_PLURALS[f.flag] : FLAG_LABELS[f.flag]}
					</button>
				{/each}
			{/if}
		</div>

		{#if tab === 'new' && lines.length}
			<div class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-1.5">
				<label class="flex cursor-pointer items-center gap-1.5 font-medium">
					<input type="checkbox" class="cursor-pointer" style="accent-color: var(--accent);" checked={allVisibleOn} onchange={(e) => setRefused(visible.map((l) => l.key), e.currentTarget.checked)} />
					{allVisibleOn ? 'Tout décocher' : 'Tout cocher'}{filter !== 'all' ? ' (filtre)' : ''}
				</label>
				{#if duplicatesOn > 0}
					<button type="button" class="cursor-pointer hover:underline" style="color: var(--amber);" onclick={() => setRefused(lines.filter((l) => l.flags.includes('duplicate')).map((l) => l.key), false)}>Décocher {duplicatesOn > 1 ? `les ${duplicatesOn} doublons possibles` : 'le doublon possible'}</button>
				{/if}
				<label class="ml-auto flex items-center gap-1 text-secondary">
					Trier
					<select class="input-surface cursor-pointer !py-0 text-[11px]" bind:value={sort} aria-label="Trier">
						<option value="flags">alertes d’abord</option>
						<option value="date">par date</option>
						<option value="amount">par montant</option>
					</select>
				</label>
			</div>
		{/if}

		<span class="sr-only" tabindex="-1" data-autofocus>Liste des opérations : flèches pour choisir, Espace pour cocher, Entrée pour importer</span>
		<ul class="min-h-0 flex-1 overflow-y-auto px-4 py-1" bind:this={listEl} aria-label="Opérations">
			{#if tab === 'new'}
				{#each shown as l, i (l.key)}
					{@const amount = signedAmount(l.tx)}
					{@const cat = chosen[l.key] ?? categoryOf(l.tx)}
					{@const off = refused.has(l.key)}
					<li data-row={i} class="row" class:row-off={off} class:row-active={i === active} class:row-alert={l.flags.some((f) => ALERT_FLAGS.has(f))}>
						<label class="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
							<input type="checkbox" class="shrink-0 cursor-pointer" style="accent-color: var(--accent);" checked={!off} onchange={(e) => setRefused([l.key], e.currentTarget.checked)} onfocus={() => (active = i)} aria-label="Importer : {label(l.tx)}, {formatEUR(amount)}" />
							<span class="tabular w-10 shrink-0 text-secondary">{shortDay(l.tx.booking_date)}</span>
							<CategoryMark id={cat} size={16} title />
							<span class="min-w-0 flex-1">
								<span class="flex min-w-0 items-center gap-1.5">
									<span class="truncate" title={l.tx.remittance_information.join(' ')}>{label(l.tx)}</span>
									{#if accounts.length > 1}<span class="meta-xs shrink-0">{accountLabel(l.tx.account ?? '')}</span>{/if}
									<span class="hidden shrink-0 items-center gap-1 sm:flex">{@render flagChips(l)}</span>
								</span>
								{#if l.twin && l.flags.includes('duplicate')}
									<span class="meta-xs block truncate" style="color: var(--amber);">↳ déjà le {shortDay(l.twin.booking_date)} : {l.twin.remittance_information.join(' ')}</span>
								{/if}
								{#if l.flags.length}<span class="flex flex-wrap gap-1 sm:hidden">{@render flagChips(l)}</span>{/if}
								{#if l.flags.includes('uncategorized')}{@render categoryPicker(l.key, label(l.tx), 'mt-0.5 w-full sm:hidden')}{/if}
							</span>
						</label>
						{#if l.flags.includes('uncategorized')}
							{@render categoryPicker(l.key, label(l.tx), 'hidden w-28 shrink-0 sm:block')}
						{:else}
							<span class="hidden w-28 shrink-0 truncate text-secondary sm:block">{getCategory(cat).label}</span>
						{/if}
						<span class="tabular w-20 shrink-0 text-right font-medium" style={amount > 0 ? 'color: var(--accent);' : ''}>{formatEUR(amount)}</span>
					</li>
				{:else}
					<li class="py-3 text-secondary">Rien de nouveau dans ce fichier.</li>
				{/each}
				{#if !showAll && visible.length > SHOWN}
					<li><button type="button" class="cursor-pointer py-1 font-medium hover:underline" style="color: var(--accent);" onclick={() => (showAll = true)}>Afficher les {visible.length - SHOWN} autres</button></li>
				{/if}
			{:else if tab === 'known'}
				<li class="meta-xs py-1">Déjà importées : laissées telles quelles (seules leurs catégories banque manquantes sont complétées).</li>
				{#each preview.known.slice(0, showAll ? undefined : SHOWN) as k, i (i)}{@render plainRow(k.tx, k.existing, k.enriches ? 'enrichie' : '')}{/each}
				{#if !showAll && preview.known.length > SHOWN}
					<li><button type="button" class="cursor-pointer py-1 font-medium hover:underline" style="color: var(--accent);" onclick={() => (showAll = true)}>Afficher les {preview.known.length - SHOWN} autres</button></li>
				{/if}
			{:else if tab === 'enriched'}
				<li class="meta-xs py-1">Déjà là sans catégorie banque : ce fichier la leur apporte.</li>
				{#each enrichedRows as k, i (i)}{@render plainRow(k.tx, k.existing, k.tx.bank_category ?? '')}{/each}
			{:else}
				<li class="meta-xs py-1">Supprimées par toi auparavant : elles ne reviennent pas.</li>
				{#each preview.blocked as tx, i (i)}{@render plainRow(tx, null, '')}{/each}
			{/if}
		</ul>

		<footer class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-t px-4 py-2" style="border-color: var(--border-subtle);">
			<div class="mr-auto min-w-0">
				<p class="tabular">
					{#each totals as t, i (i)}{i ? ' · ' : ''}<span style={t.startsWith('+') ? 'color: var(--accent);' : t.includes('refusée') ? 'color: var(--amber);' : i === 0 ? 'font-weight: 600;' : ''}>{t}</span>{/each}
				</p>
				<label class="meta-xs flex cursor-pointer items-center gap-1.5" title="Sinon l’import se fait directement, comme avant">
					<input type="checkbox" class="cursor-pointer" style="accent-color: var(--accent);" checked={importReviewState.mode === 'alerts'} onchange={(e) => setReviewMode(e.currentTarget.checked ? 'alerts' : 'always')} />
					N’ouvrir cette fenêtre que s’il y a un doublon ou un montant inhabituel
				</label>
				<p class="meta-xs hidden sm:block">↑↓ choisir · Espace cocher · Entrée importer · Échap annuler{refused.size ? ' · décochées = jamais reproposées' : ''}</p>
			</div>
			<div class="ml-auto flex shrink-0 gap-2">
			<button type="button" class="btn btn-secondary btn-sm" onclick={() => cancel()} title="Ne rien importer de ce fichier (Échap)">Annuler</button>
			<button type="button" class="btn btn-primary btn-sm" onclick={importChecked}>
				{lines.length === 0 ? 'OK' : accepted.length === 0 ? 'Tout refuser' : `Importer ${accepted.length}`}
			</button>
			</div>
		</footer>
	</div>
</div>

<style>
	.review-overlay {
		background-color: rgba(0, 0, 0, 0.5);
		animation: review-fade 160ms ease-out backwards;
	}

	.review-panel {
		animation: review-pop 160ms cubic-bezier(0.2, 0.6, 0.2, 1) backwards;
		box-shadow: var(--shadow-soft);
		outline: none;
	}

	.row {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 26px;
		padding: 2px 4px;
		border-bottom: 1px solid var(--border-subtle);
		border-radius: 3px;
	}

	.row-active {
		background-color: var(--surface-hover);
	}

	.row-alert {
		box-shadow: inset 2px 0 0 var(--amber);
	}

	.row-off > :not(:first-child),
	.row-off label > :not(input) {
		opacity: 0.45;
	}

	.row-off > .tabular {
		text-decoration: line-through;
	}

	.flag {
		flex-shrink: 0;
		border-radius: 3px;
		padding: 0 4px;
		font-size: 10px;
		line-height: 15px;
		color: var(--text-secondary);
		background-color: var(--surface-hover);
	}

	.flag-alert {
		color: var(--amber);
		background-color: var(--amber-soft);
	}

	.seg {
		display: inline-flex;
		border: 1px solid var(--hairline);
		border-radius: 6px;
		overflow: hidden;
	}

	.seg button {
		cursor: pointer;
		padding: 1px 8px;
		font-size: 11px;
		color: var(--text-secondary);
	}

	.seg button + button {
		border-left: 1px solid var(--hairline);
	}

	.seg-on {
		background-color: var(--accent-soft);
		color: var(--text) !important;
	}

	@keyframes review-fade {
		from {
			opacity: 0;
		}
	}

	@keyframes review-pop {
		from {
			opacity: 0;
			transform: translateY(6px);
		}
	}
</style>
