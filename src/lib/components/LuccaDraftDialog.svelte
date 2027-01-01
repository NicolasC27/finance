<script lang="ts">
	import { modal } from '$lib/actions/modal';
	import { signedAmount } from '$lib/data';
	import { formatDate, formatDateShort, formatEUR, formatMonth } from '$lib/format';
	import { merchantLabel } from '$lib/merchant';
	import { currencyFromLabel, isAllowance, purchaseDateFromLabel } from '$lib/portage';
	import { getMatches, portageState } from '$lib/portage.svelte';
	import { natureNamed, recurringExpenses, suggestNature, type LuccaDraftItem, type LuccaNature, type RecurringExpense } from '$lib/lucca';
	import { LUCCA_EXPENSES_URL, closeLuccaDraft, luccaDraftList, luccaDraftUi, luccaNatureList, luccaReceiptFile, makeLuccaDraft, openLuccaReceipt } from '$lib/lucca.svelte';
	import { todayIso } from '$lib/rangeCalendar';
	import { showSuccess } from '$lib/ui.svelte';

	/**
	 * « Brouillon de note de frais Lucca » on a card purchase (#280): nature (offered from the past
	 * expense reports), day of the purchase, amount in euros or in the currency written on the
	 * statement, comment and the receipt (required). The app makes a DRAFT in Lucca; the user
	 * checks it there and adds it to a claim: nothing is ever submitted from here.
	 * Without a purchase (#281: remote-work allowance…) nature, day and amount are typed in, and the
	 * expenses of the last months can be made again in one click.
	 */

	const tx = $derived(luccaDraftUi.tx);
	const merchant = $derived(tx ? merchantLabel(tx.remittance_information) || tx.remittance_information[0] || '' : '');
	const foreign = $derived(tx ? currencyFromLabel(tx) : null);
	const eur = $derived(tx ? Math.abs(signedAmount(tx)) : 0);
	const repeats = $derived(tx ? [] : recurringExpenses(portageState.data.notes));

	let natures = $state<LuccaNature[] | null>(null);
	let natureId = $state<number | null>(null);
	let date = $state('');
	let inCurrency = $state(false);
	let comment = $state('');
	let file = $state<File | null>(null);
	let loadError = $state('');
	let typed = $state<number | null>(null);
	let repeated = $state<string | null>(null);
	let fileFrom = $state('');
	let fileBusy = $state(false);
	let fileInput = $state<HTMLInputElement | null>(null);
	let previewUrl = $state<string | null>(null);
	let drafts = $state<LuccaDraftItem[] | null>(null);

	$effect(() => {
		const want = luccaDraftUi.preset;
		if (!want || !natures || drafts === null) return;
		const r = recurringExpenses(portageState.data.notes, 10).find((x) => sameNature(x.nature, want));
		luccaDraftUi.preset = null;
		if (r) void repeat(r);
	});

	$effect(() => {
		if (!file) {
			previewUrl = null;
			return;
		}
		const url = URL.createObjectURL(file);
		previewUrl = url;
		return () => URL.revokeObjectURL(url);
	});

	$effect(() => {
		luccaDraftList()
			.then((list) => (drafts = list))
			.catch(() => (drafts = []));
	});

	const sameNature = (a: string | undefined, b: string) => !!a && a.trim().toLowerCase() === b.trim().toLowerCase();
	/** Receipt to offer again: the latest line's, else the one of a draft of that nature waiting in Lucca. */
	function receiptOf(r: RecurringExpense): { id: string; from: string } | null {
		if (r.receipt) return { id: r.receipt, from: `de la note de ${formatMonth(r.month).toLowerCase()}` };
		const d = drafts?.find((x) => sameNature(x.nature, r.nature) && x.receipts.length);
		return d ? { id: d.receipts[0]!, from: `du brouillon du ${formatDateShort(d.date)}` } : null;
	}

	$effect(() => {
		date = tx ? purchaseDateFromLabel(tx) : todayIso();
		inCurrency = !!foreign;
		comment = merchant;
	});

	$effect(() => {
		luccaNatureList()
			.then((list) => {
				natures = list;
				const past = [...getMatches().values()].flat().map((r) => ({ merchant: r.tx ? merchantLabel(r.tx.remittance_information) : undefined, nature: r.ligne.nature, allowance: isAllowance(r.ligne) }));
				natureId = tx ? (suggestNature(merchant, past, list)?.id ?? null) : null;
			})
			.catch((e: unknown) => (loadError = e instanceof Error ? e.message : String(e)));
	});

	const amount = $derived(!tx ? (typed ?? 0) : inCurrency && foreign ? foreign.montant : eur);
	const currency = $derived(inCurrency && foreign ? foreign.code : 'EUR');
	const ready = $derived(!!natureId && /^\d{4}-\d{2}-\d{2}$/.test(date) && amount > 0 && amount < 100_000 && !!file && !luccaDraftUi.busy);

	async function repeat(r: RecurringExpense) {
		repeated = r.nature;
		natureId = natures ? (natureNamed(natures, r.nature)?.id ?? natureId) : natureId;
		typed = r.amount;
		comment = r.comment ?? '';
		const source = receiptOf(r);
		if (!source) return;
		fileBusy = true;
		const f = await luccaReceiptFile(source.id, `justificatif-${r.nature.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`);
		fileBusy = false;
		if (repeated !== r.nature) return;
		if (f) {
			file = f;
			fileFrom = `repris ${source.from}`;
		} else luccaDraftUi.error = 'Le justificatif du mois dernier n’a pas pu être lu dans Lucca : choisis-le.';
	}

	function pick(e: Event) {
		const f = (e.currentTarget as HTMLInputElement).files?.[0] ?? null;
		if (!f) return;
		const ok = ['application/pdf', 'image/jpeg', 'image/png'].includes(f.type) && f.size <= 15 * 1024 * 1024;
		file = ok ? f : null;
		fileFrom = '';
		luccaDraftUi.error = ok ? '' : 'Justificatif attendu : PDF, JPEG ou PNG de 15 Mo au plus.';
	}

	async function submit() {
		if (!ready || !natureId || !file) return;
		const id = await makeLuccaDraft({ natureId, date, amount: Math.round(amount * 100) / 100, currency, ...(merchant ? { merchant: merchant.slice(0, 200) } : {}), ...(comment.trim() ? { comment: comment.trim().slice(0, 200) } : {}) }, file);
		if (id === null) return;
		closeLuccaDraft();
		showSuccess('Brouillon créé dans Lucca : vérifie-le et ajoute-le à ta note de frais', 'Ouvrir Lucca', () => window.open(LUCCA_EXPENSES_URL, '_blank', 'noopener'));
	}
</script>

<div class="lucca-overlay fixed inset-0 z-50 flex items-center justify-center p-4" role="presentation">
	<div class="lucca-panel @container max-h-[92vh] w-full max-w-[880px] overflow-y-auto rounded-lg border p-5" style="border-color: var(--hairline); background-color: var(--surface);" role="dialog" aria-modal="true" aria-labelledby="lucca-draft-title" use:modal={{ onEscape: closeLuccaDraft }}>
		<h2 id="lucca-draft-title" class="serif text-xl">Brouillon de note de frais</h2>
		{#if tx}
			<p class="meta-xs mt-1">{merchant} · {formatDate(purchaseDateFromLabel(tx))} · {formatEUR(eur)}{#if foreign} · {foreign.montant.toLocaleString('fr-FR')} {foreign.code}{/if}</p>
		{:else if repeats.length}
			<div class="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Comme le mois dernier">
				<span class="meta-xs">Comme le mois dernier :</span>
				{#each repeats as r (r.nature)}
					<button type="button" class="chip px-2 py-0.5 text-[11px] {repeated === r.nature ? 'chip-accent' : 'chip-outline'}" aria-pressed={repeated === r.nature} title={r.comment ? `${r.nature} · ${r.comment}` : r.nature} onclick={() => void repeat(r)}>{r.nature} · {formatEUR(r.amount)}{#if receiptOf(r)} · PDF{/if}</button>
				{/each}
			</div>
		{:else}
			<p class="meta-xs mt-1">Dépense sans achat carte : indemnité, forfait…</p>
		{/if}

		<div class="mt-4 grid gap-4 @min-[44rem]:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
		<form
			class="space-y-3 text-[13px]"
			onsubmit={(e) => {
				e.preventDefault();
				void submit();
			}}
		>
			<label class="block">
				<span class="meta-xs mb-1 block">Nature</span>
				{#if natures}
					<select class="input-surface w-full cursor-pointer" bind:value={natureId} data-autofocus>
						<option value={null} disabled>Choisir…</option>
						{#each natures as n (n.id)}<option value={n.id}>{n.name}</option>{/each}
					</select>
				{:else if loadError}
					<span class="meta-xs" style="color: var(--amber);" role="alert">{loadError}</span>
				{:else}
					<span class="meta-xs">Lecture des natures Lucca…</span>
				{/if}
			</label>
			<div class="flex flex-wrap gap-3">
				<label class="block">
					<span class="meta-xs mb-1 block">{tx ? 'Date d’achat' : 'Date'}</span>
					<input type="date" class="input-surface" bind:value={date} />
				</label>
				{#if !tx}
					<label class="block">
						<span class="meta-xs mb-1 block">Montant (€)</span>
						<input type="number" class="input-surface tabular w-28" min="0.01" max="99999" step="0.01" bind:value={typed} />
					</label>
				{:else}
				<div>
					<span class="meta-xs mb-1 block">Montant</span>
					<p class="tabular py-1.5">{amount.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {currency}</p>
					{#if foreign}
						<label class="meta-xs flex items-center gap-1.5"><input type="checkbox" bind:checked={inCurrency} /> en {foreign.code} (Lucca convertit à son taux)</label>
					{/if}
				</div>
				{/if}
			</div>
			<label class="block">
				<span class="meta-xs mb-1 block">Commentaire</span>
				<input type="text" class="input-surface w-full" maxlength="200" bind:value={comment} />
			</label>
			<div>
				<span class="meta-xs mb-1 block">Justificatif (PDF, JPEG ou PNG)</span>
				<div class="flex min-w-0 items-center gap-2">
					<button type="button" class="btn btn-secondary btn-sm flex-none" disabled={fileBusy} onclick={() => fileInput?.click()}>{file ? 'Remplacer…' : 'Choisir…'}</button>
					<span class="meta-xs min-w-0 truncate">{fileBusy ? 'Lecture du justificatif dans Lucca…' : file ? `${file.name}${fileFrom ? ` · ${fileFrom}` : ''}` : 'aucun fichier'}</span>
				</div>
				<input bind:this={fileInput} type="file" class="hidden" accept="application/pdf,image/jpeg,image/png" onchange={pick} />
			</div>
			{#if luccaDraftUi.error}<p class="meta-xs" style="color: var(--amber);" role="alert">{luccaDraftUi.error}</p>{/if}
			<p class="meta-xs">Un brouillon seulement : tu le vérifies dans Lucca et tu l’ajoutes toi-même à ta note de frais.</p>
			<div class="flex justify-end gap-2 pt-1">
				<button type="button" class="btn btn-ghost btn-sm" disabled={luccaDraftUi.busy} onclick={closeLuccaDraft}>Annuler</button>
				<button type="submit" class="btn btn-primary btn-sm" disabled={!ready}>{luccaDraftUi.busy ? 'Envoi à Lucca… (≈ 20 s)' : 'Créer le brouillon'}</button>
			</div>
		</form>
		<aside class="min-w-0 space-y-3 text-[12px]" aria-label="Justificatif et brouillons">
			<div class="preview-box overflow-hidden rounded border">
				{#if previewUrl && file?.type === 'application/pdf'}
					<iframe src="{previewUrl}#toolbar=0&navpanes=0&view=FitH" title="Aperçu du justificatif" class="h-[340px] w-full"></iframe>
				{:else if previewUrl}
					<img src={previewUrl} alt="Aperçu du justificatif" class="h-[340px] w-full object-contain" />
				{:else}
					<p class="meta-xs flex h-[120px] items-center justify-center">{fileBusy ? 'Lecture du justificatif…' : 'Aperçu du justificatif'}</p>
				{/if}
			</div>
			<div>
				<p class="meta-xs mb-1 flex items-center gap-2"><span class="flex-1">En attente dans Lucca (pas encore dans une note)</span><a class="underline" href={LUCCA_EXPENSES_URL} target="_blank" rel="noopener">Mettre dans une note ↗</a></p>
				{#if drafts === null}
					<p class="meta-xs">Lecture…</p>
				{:else if !drafts.length}
					<p class="meta-xs">Aucun brouillon.</p>
				{:else}
					<ul class="divide-y divide-[var(--border-subtle)]">
						{#each drafts.slice(0, 6) as d (d.id)}
							<li class="flex items-center gap-2 py-1">
								<span class="tabular w-12 flex-none text-secondary">{formatDateShort(d.date)}</span>
								<span class="min-w-0 flex-1 truncate" title={d.comment ? `${d.nature ?? ''} · ${d.comment}` : d.nature}>{d.nature ?? 'lecture en cours'}{#if d.comment}<span class="meta-xs"> · {d.comment}</span>{/if}</span>
								{#if d.amount !== undefined}<span class="tabular flex-none">{d.currency && d.currency !== 'EUR' ? `${d.amount.toLocaleString('fr-FR')} ${d.currency}` : formatEUR(d.amount)}</span>{/if}
								{#if d.receipts[0]}<button type="button" class="receipt-btn flex-none" title="Ouvrir le justificatif" onclick={() => void openLuccaReceipt(d.receipts[0]!, `Brouillon · ${d.nature ?? ''} · ${formatDateShort(d.date)}`)}>PDF</button>{/if}
							</li>
						{/each}
					</ul>
					{#if drafts.length > 6}<p class="meta-xs mt-1">+ {drafts.length - 6} autres dans Lucca</p>{/if}
				{/if}
			</div>
		</aside>
		</div>
	</div>
</div>

<style>
	.lucca-overlay {
		background-color: rgba(0, 0, 0, 0.5);
	}
	.preview-box {
		border-color: var(--hairline);
		background-color: var(--surface-2, var(--surface));
	}
	.receipt-btn {
		border: 1px solid var(--hairline);
		border-radius: 4px;
		padding: 0 0.3rem;
		font-size: 10px;
		line-height: 1.5;
		color: var(--text-secondary);
	}
	.receipt-btn:hover {
		color: var(--accent);
		border-color: var(--accent);
	}
</style>
