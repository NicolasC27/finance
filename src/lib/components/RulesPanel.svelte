<script lang="ts">
	import { tick, untrack } from 'svelte';
	import type { CategoryId } from '$lib/types';
	import type { Transaction } from '$lib/types';
	import { CATEGORIES, categorize, getCategory, ruleFor, txKey, type CatRule } from '$lib/categories';
	import { addRule, dismissKeyword, isGenericKeyword, removeRule, restoreKeyword, restoreRule, rulesState } from '$lib/rules.svelte';
	import { getMerchantCategoryMap, getTransactions } from '$lib/store.svelte';
	import { budgetState, patchOverrides, patchTxSubOverrides, setTxSubOverrides } from '$lib/budget.svelte';
	import { signedAmount } from '$lib/data';
	import { getSubcategory, subcategoriesFor } from '$lib/subcategories';
	import { merchantKey, merchantLabel } from '$lib/merchant';
	import { fold } from '$lib/searchQuery';
	import { formatDateShort, formatEUR, formatMonth } from '$lib/format';
	import { showToast, uiState } from '$lib/ui.svelte';
	import { navigate, route } from '$lib/router.svelte';
	import { sidePanelState } from '$lib/sidePanel.svelte';
	import { categoryMonthly, keywordReach, monthlyAverage, narrowerRules, outliers, ruleOverlaps, ruleSuggestions, ruleUsage, usageOf } from '$lib/rulesInsight';
	import SidePanel from '$lib/components/SidePanel.svelte';
	import CategoryMark from '$lib/components/CategoryMark.svelte';
	import MonthStrip from '$lib/components/MonthStrip.svelte';
	import { monthBuckets, type StripBar } from '$lib/monthStrip';

	/**
	 * Learned rules (merchant label → category, optional subcategory) in the right-hand panel, full
	 * height beside the operations. Suggestions from repeated manual choices come first; each rule
	 * says what it categorises today, when it last did, the manual choices that contradict it and the
	 * broader rule it beats. A category change is previewed before it applies; a click on the name
	 * edits the keyword (live reach) and the subcategory. « N op. » shows the operations on the
	 * Transactions page and leaves the panel open on desktop.
	 */

	type Sort = 'count' | 'recent' | 'name' | 'category' | 'issues';
	const SUGGESTIONS_SHOWN = 6;
	/** Past this many operations, the groups of a pending change start folded. */
	const FOLD_FROM = 8;

	let query = $state('');
	let sort = $state<Sort>('count');
	let pending = $state<{ keyword: string; categoryId: CategoryId } | null>(null);
	/** Operations of the pending change left in their current category (kept by hand). */
	let keep = $state<Set<string>>(new Set());
	/** « À partir de » month of the pending change ('' = all operations). */
	let since = $state('');
	/** Label groups whose fold was flipped by hand in the pending change. */
	let unfolded = $state<Set<string>>(new Set());
	let editing = $state<{ keyword: string; text: string; initial: string; categoryId: CategoryId; subId: string } | null>(null);
	let allSuggestions = $state(false);
	let listEl: HTMLElement | undefined = $state();

	const open = $derived(uiState.rulesPanelOpen);
	const txs = $derived(open ? getTransactions() : []);
	const usage = $derived(ruleUsage(txs, rulesState.rules, budgetState.overrides));
	const overlaps = $derived(ruleOverlaps(rulesState.rules));
	const suggestions = $derived(open ? ruleSuggestions(txs, rulesState.rules, budgetState.overrides, rulesState.dismissed, isGenericKeyword) : []);
	const issues = (r: CatRule) => usageOf(usage, r.keyword).contradicted + (overlaps.has(r.keyword) ? 1 : 0);

	const visible = $derived.by(() => {
		const q = fold(query.trim());
		const u = (k: string) => usageOf(usage, k);
		const list = rulesState.rules.filter((r) => !q || fold(r.keyword).includes(q) || fold(getCategory(r.categoryId).label).includes(q));
		const byCount = (a: CatRule, b: CatRule) => u(b.keyword).count - u(a.keyword).count || a.keyword.localeCompare(b.keyword);
		if (sort === 'name') return list.sort((a, b) => a.keyword.localeCompare(b.keyword));
		if (sort === 'recent') return list.sort((a, b) => u(b.keyword).last.localeCompare(u(a.keyword).last) || byCount(a, b));
		if (sort === 'category') return list.sort((a, b) => getCategory(a.categoryId).label.localeCompare(getCategory(b.categoryId).label) || byCount(a, b));
		if (sort === 'issues') return list.sort((a, b) => issues(b) - issues(a) || byCount(a, b));
		return list.sort(byCount);
	});
	const unused = $derived(rulesState.rules.filter((r) => usageOf(usage, r.keyword).count === 0));
	const pendingOps = $derived.by((): Transaction[] => {
		if (!pending) return [];
		const k = pending.keyword;
		return txs.filter((tx) => !budgetState.overrides[txKey(tx)] && ruleFor(tx, rulesState.rules)?.keyword === k).sort((a, b) => b.booking_date.localeCompare(a.booking_date));
	});
	const moving = $derived(pendingOps.filter((tx) => !keep.has(txKey(tx))));
	const pendingMonths = $derived([...new Set(pendingOps.map((tx) => tx.booking_date.slice(0, 7)))].sort().reverse());
	/** Operations of the pending change by merchant label, the biggest first. */
	const pendingGroups = $derived.by(() => {
		const by = new Map<string, Transaction[]>();
		for (const tx of pendingOps) {
			const k = merchantKey(tx.remittance_information) || tx.remittance_information.join(' ');
			const list = by.get(k);
			if (list) list.push(tx);
			else by.set(k, [tx]);
		}
		return [...by].map(([key, ops]) => ({ key, ops, keys: ops.map((t) => txKey(t)), total: ops.reduce((sum, t) => sum + Math.abs(signedAmount(t)), 0) })).sort((a, b) => b.ops.length - a.ops.length || b.total - a.total);
	});

	/** Kept operations from the quick choices: before « à partir de », above the amount, the odd ones out. */
	/** Operations kept by the amount choices: above « garder au-dessus de », and the odd ones out while kept. */
	function amountKept(): Set<string> {
		const limit = Number(String(above).replace(',', '.'));
		const odd = new Set(oddKept ? oddOnes.map((t) => txKey(t)) : []);
		return new Set(pendingOps.filter((tx) => (limit > 0 && Math.abs(signedAmount(tx)) > limit) || odd.has(txKey(tx))).map((tx) => txKey(tx)));
	}

	function rebuildKeep() {
		const kept = amountKept();
		if (since) for (const tx of pendingOps) if (tx.booking_date.slice(0, 7) < since) kept.add(txKey(tx));
		keep = kept;
	}

	function chooseSince(month: string) {
		since = month;
		rebuildKeep();
	}

	const pad = (n: number) => String(n).padStart(2, '0');
	const now = new Date();
	const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
	const categoryOfTx = (tx: Transaction) => categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap());

	/** Odd ones out of the pending change (amount far above the others), kept aside by default. */
	const oddOnes = $derived(outliers(pendingOps));
	/** Budget effect of the change: monthly shift and the two categories before / after, against their envelopes. */
	const budgetEffect = $derived.by(() => {
		if (!pending) return null;
		const from = rulesState.rules.find((r) => r.keyword === pending!.keyword)?.categoryId;
		if (!from) return null;
		const shift = monthlyAverage(moving, today);
		const all = txs;
		const line = (id: CategoryId, delta: number) => {
			const before = categoryMonthly(all, categoryOfTx, id, today);
			const budget = budgetState.budgets[id] ?? 0;
			return { id, before, after: before + delta, budget, over: budget > 0 && before + delta > budget };
		};
		return { shift, to: line(pending.categoryId, shift), from: line(from, -shift) };
	});
	/** Groups kept whole whose label is more precise than the rule: offered as rules of their own. */
	const narrower = $derived(pending && moving.length > 0 ? narrowerRules(pendingGroups, keep, pending.keyword) : []);
	let narrowOff = $state<Set<string>>(new Set());

	/** Months spanned by the pending change, oldest first, empty ones included (gaps show). */
	const strip = $derived(
		monthBuckets(pendingOps).map((b): StripBar & { keys: string[] } => {
			const keys = b.ops.map((t) => txKey(t));
			const kept = keys.filter((k) => keep.has(k)).length;
			return { month: b.month, total: b.total, count: keys.length, keys, state: kept === 0 ? 'on' : kept === keys.length ? 'off' : 'partial', note: kept ? `${kept} gardée${kept > 1 ? 's' : ''}` : undefined };
		})
	);

	/** Month strip choice: the months in the range move, the others stay; a click alone flips one month. */
	function pickMonths(a: number, b: number) {
		since = '';
		if (a === b) {
			const bar = strip[a]!;
			setKeep(bar.keys, bar.state !== 'off');
			return;
		}
		const inRange = new Set(strip.slice(a, b + 1).flatMap((x) => x.keys));
		const kept = amountKept();
		for (const tx of pendingOps) if (!inRange.has(txKey(tx))) kept.add(txKey(tx));
		keep = kept;
	}

	let above = $state('');
	let oddKept = $state(true);

	/** Operations of a group by month, the latest first. */
	function monthsOf(ops: Transaction[]) {
		const by = new Map<string, Transaction[]>();
		for (const tx of ops) {
			const m = tx.booking_date.slice(0, 7);
			const list = by.get(m);
			if (list) list.push(tx);
			else by.set(m, [tx]);
		}
		return [...by]
			.sort((a, b) => b[0].localeCompare(a[0]))
			.map(([month, list]) => ({ month, ops: list, keys: list.map((t) => txKey(t)), total: list.reduce((sum, t) => sum + Math.abs(signedAmount(t)), 0) }));
	}

	function toggleGroup(key: string) {
		const next = new Set(unfolded);
		if (next.has(key)) next.delete(key);
		else next.add(key);
		unfolded = next;
	}

	function resetPending() {
		since = '';
		above = '';
		oddKept = true;
		unfolded = new Set();
		narrowOff = new Set();
		rebuildKeep();
	}
	const movingTotal = $derived(moving.reduce((sum, tx) => sum + Math.abs(signedAmount(tx)), 0));

	function setKeep(keys: string[], kept: boolean) {
		const next = new Set(keep);
		for (const k of keys) {
			if (kept) next.add(k);
			else next.delete(k);
		}
		keep = next;
	}

	const editKeyword = $derived(!editing ? '' : editing.text.trim() === editing.initial ? editing.keyword : merchantKey([editing.text]));
	const editReach = $derived(editing ? keywordReach(txs, rulesState.rules, budgetState.overrides, editing.keyword, editKeyword, editing.categoryId) : 0);

	$effect(() => {
		const focus = uiState.rulesFocus;
		if (!open || !focus) return;
		void tick().then(() => listEl?.querySelector(`[data-rule="${CSS.escape(focus)}"]`)?.scrollIntoView({ block: 'center' }));
	});

	function close() {
		uiState.rulesPanelOpen = false;
		uiState.rulesFocus = '';
		pending = null;
		editing = null;
	}

	/** Set while « N op. » takes the user to Transactions: that page change keeps the panel open. */
	let showing = false;

	function show(keyword: string) {
		uiState.rulesFocus = keyword;
		uiState.txRule = keyword;
		if (route.path !== '/transactions') {
			showing = true;
			navigate('/transactions');
		}
		if (!sidePanelState.wide) uiState.rulesPanelOpen = false;
	}

	/** Opening the rules closes the other right-edge panels, like they close each other. */
	$effect(() => {
		if (!open) return;
		untrack(() => {
			uiState.settingsOpen = false;
			uiState.moduleOptions = null;
			uiState.importPanelOpen = false;
		});
	});

	/** Another right-edge panel opening closes the rules. */
	$effect(() => {
		if (!uiState.settingsOpen && !uiState.moduleOptions && !uiState.importPanelOpen) return;
		untrack(() => {
			if (uiState.rulesPanelOpen) close();
		});
	});

	/** Changing page closes the rules, except the trip « N op. » makes to Transactions. */
	$effect(() => {
		void route.path;
		untrack(() => {
			if (showing) showing = false;
			else if (uiState.rulesPanelOpen) close();
		});
	});

	function remove(keywords: string[]) {
		const removed = rulesState.rules.filter((r) => keywords.includes(r.keyword));
		for (const k of keywords) removeRule(k);
		showToast(removed.length > 1 ? `${removed.length} règles supprimées` : `Règle « ${merchantLabel([keywords[0]!])} » supprimée`, 'Annuler', () => {
			for (const r of removed) restoreRule(r.keyword, r);
		});
	}

	function applyCategory() {
		if (!pending) return;
		const { keyword, categoryId } = pending;
		const old = rulesState.rules.find((r) => r.keyword === keyword);
		const from = old?.categoryId;
		const ownRules = from ? narrower.filter((g) => !narrowOff.has(g.key)) : [];
		const byRule = new Set(ownRules.flatMap((g) => g.keys));
		const kept = from ? [...keep].filter((k) => !byRule.has(k)) : [];
		const keptTxs = pendingOps.filter((tx) => kept.includes(txKey(tx)));
		const subBefore: Record<string, string | null | undefined> = {};
		for (const k of kept) subBefore[k] = budgetState.subOverrides.byTx[k];
		pending = null;
		const created = ownRules.map((g) => ({ keyword: g.key, previous: addRule(g.key, from!, old?.subId).previous }));
		patchOverrides(Object.fromEntries(kept.map((k) => [k, from!])));
		if (old?.subId) setTxSubOverrides(keptTxs.map((tx) => ({ tx, subId: old.subId! })));
		const { previous } = addRule(keyword, categoryId);
		resetPending();
		const parts = [
			kept.length ? `${plural(kept.length, 'opération')} gardée${kept.length > 1 ? 's' : ''} en ${getCategory(from!).label}` : '',
			created.length ? `${plural(created.length, 'règle')} plus précise${created.length > 1 ? 's' : ''} créée${created.length > 1 ? 's' : ''}` : ''
		].filter(Boolean);
		showToast(`« ${merchantLabel([keyword])} » → ${getCategory(categoryId).label}${parts.length ? ` · ${parts.join(' · ')}` : ''}`, 'Annuler', () => {
			restoreRule(keyword, previous);
			patchOverrides(Object.fromEntries(kept.map((k) => [k, null])));
			if (old?.subId) patchTxSubOverrides(subBefore);
			for (const c of created) restoreRule(c.keyword, c.previous);
		});
	}

	function startEdit(r: CatRule) {
		pending = null;
		editing = { keyword: r.keyword, text: merchantLabel([r.keyword]), initial: merchantLabel([r.keyword]), categoryId: r.categoryId, subId: r.subId ?? '' };
	}

	function saveEdit() {
		if (!editing || !editKeyword) return;
		const { keyword, categoryId, subId } = editing;
		const old = rulesState.rules.find((r) => r.keyword === keyword);
		const replaced = editKeyword !== keyword ? rulesState.rules.find((r) => r.keyword === editKeyword) : undefined;
		editing = null;
		if (editKeyword !== keyword) removeRule(keyword);
		addRule(editKeyword, categoryId, subId || undefined);
		uiState.rulesFocus = editKeyword;
		showToast(`Règle « ${merchantLabel([editKeyword])} » enregistrée`, 'Annuler', () => {
			restoreRule(editKeyword, replaced);
			if (old) restoreRule(old.keyword, old);
		});
	}

	function createFromSuggestion(keyword: string, categoryId: CategoryId) {
		const { previous } = addRule(keyword, categoryId);
		uiState.rulesFocus = keyword;
		showToast(`Règle « ${merchantLabel([keyword])} » → ${getCategory(categoryId).label} créée`, 'Annuler', () => restoreRule(keyword, previous));
	}

	function ignoreSuggestion(keyword: string) {
		dismissKeyword(keyword);
		showToast(`« ${merchantLabel([keyword])} » ne sera plus suggéré`, 'Annuler', () => restoreKeyword(keyword));
	}

	const dayFmt = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });
	const shortDay = (iso: string) => dayFmt.format(new Date(`${iso.slice(0, 10)}T12:00:00`));
	const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;
</script>

{#snippet opRow(op: Transaction)}
	{@const k = txKey(op)}
	{@const amount = signedAmount(op)}
	<li>
		<label class="flex min-h-[22px] cursor-pointer items-center gap-2" class:op-kept={keep.has(k)}>
			<input type="checkbox" class="shrink-0 cursor-pointer" style="accent-color: var(--accent);" checked={!keep.has(k)} onchange={(e) => setKeep([k], !e.currentTarget.checked)} aria-label="Déplacer : {op.remittance_information.join(' ')}" />
			<span class="tabular w-16 shrink-0 text-secondary">{shortDay(op.booking_date)}</span>
			<span class="min-w-0 flex-1 truncate" title={op.remittance_information.join(' ')}>{op.remittance_information.join(' ')}</span>
			<span class="tabular shrink-0" style={amount > 0 ? 'color: var(--accent);' : ''}>{formatEUR(amount)}</span>
		</label>
	</li>
{/snippet}

<SidePanel {open} title="Règles apprises" onClose={close} width={480}>
	<div class="text-[12px]" bind:this={listEl}>
		<p class="meta-xs">{plural(rulesState.rules.length, 'règle')} · appliquées aussi aux prochains imports · clic sur un nom pour le modifier</p>

		{#if suggestions.length > 0}
			<section class="mt-2 rounded-md p-2" style="background-color: var(--accent-soft);" aria-label="Suggestions">
				<p class="font-medium">Suggestions ({suggestions.length})<span class="meta-xs font-normal">{" · "}commerçants rangés plusieurs fois à la main pareil</span></p>
				<ul class="mt-1">
					{#each allSuggestions ? suggestions : suggestions.slice(0, SUGGESTIONS_SHOWN) as s (s.keyword)}
						<li class="flex min-h-[26px] items-center gap-2">
							<CategoryMark id={s.categoryId} size={16} />
							<span class="min-w-0 flex-1 truncate" title={s.keyword}>{merchantLabel([s.keyword])} <span class="meta-xs">· {s.count}× en {getCategory(s.categoryId).label}</span></span>
							<button type="button" class="btn btn-primary btn-sm !px-2 !py-0 text-[11px]" onclick={() => createFromSuggestion(s.keyword, s.categoryId)}>Créer</button>
							<button type="button" class="cursor-pointer px-1 text-secondary hover:text-[var(--text)]" title="Ne plus suggérer" aria-label="Ne plus suggérer {s.keyword}" onclick={() => ignoreSuggestion(s.keyword)}>✕</button>
						</li>
					{/each}
				</ul>
				{#if !allSuggestions && suggestions.length > SUGGESTIONS_SHOWN}
					<button type="button" class="cursor-pointer text-xs hover:underline" style="color: var(--accent);" onclick={() => (allSuggestions = true)}>Voir les {suggestions.length - SUGGESTIONS_SHOWN} autres</button>
				{/if}
			</section>
		{/if}

		<div class="sticky top-0 z-10 -mx-1 mt-2 flex flex-wrap items-center gap-2 px-1 py-1.5" style="background-color: var(--surface);">
			<input type="search" class="input-surface min-w-0 flex-1 !py-1 text-xs" placeholder="Chercher un libellé ou une catégorie" bind:value={query} aria-label="Chercher une règle" />
			<select class="input-surface cursor-pointer !py-1 text-xs" bind:value={sort} aria-label="Trier">
				<option value="count">les plus utilisées</option>
				<option value="recent">utilisées récemment</option>
				<option value="issues">à vérifier d’abord</option>
				<option value="name">A → Z</option>
				<option value="category">par catégorie</option>
			</select>
			{#if unused.length > 0}
				<button type="button" class="basis-full cursor-pointer text-left text-xs hover:underline" style="color: var(--amber);" title={unused.map((r) => merchantLabel([r.keyword])).join(', ')} onclick={() => remove(unused.map((r) => r.keyword))}>
					Supprimer {unused.length > 1 ? `les ${unused.length} règles` : 'la règle'} sans effet
				</button>
			{/if}
		</div>

		<ul aria-label="Règles">
			{#each visible as rule (rule.keyword)}
				{@const u = usageOf(usage, rule.keyword)}
				{@const beaten = overlaps.get(rule.keyword) ?? []}
				{@const sub = rule.subId ? getSubcategory(rule.subId) : null}
				<li class="rule" class:rule-focus={uiState.rulesFocus === rule.keyword} data-rule={rule.keyword}>
					{#if editing?.keyword === rule.keyword}
						<form
							class="flex flex-col gap-1.5 py-1.5"
							onsubmit={(e) => {
								e.preventDefault();
								saveEdit();
							}}
						>
							<label class="flex items-center gap-2">
								<span class="w-24 shrink-0 text-secondary">Libellé</span>
								<!-- svelte-ignore a11y_autofocus -->
								<input class="input-surface min-w-0 flex-1 !py-0.5 text-xs" bind:value={editing.text} autofocus aria-label="Mot-clé de la règle" />
							</label>
							<p class="meta-xs pl-[6.5rem]" style={editReach === 0 ? 'color: var(--amber);' : ''}>
								{editKeyword ? `« ${editKeyword} » rangerait ${plural(editReach, 'opération')}` : 'Libellé vide'}{editKeyword !== rule.keyword && editKeyword ? ` (aujourd’hui ${u.count})` : ''}
							</p>
							<label class="flex items-center gap-2">
								<span class="w-24 shrink-0 text-secondary">Catégorie</span>
								<select class="input-surface flex-1 cursor-pointer !py-0 text-[11px]" bind:value={editing.categoryId} onchange={() => editing && (editing.subId = '')} aria-label="Catégorie">
									{#each CATEGORIES as c (c.id)}<option value={c.id}>{c.label}</option>{/each}
								</select>
							</label>
							<label class="flex items-center gap-2">
								<span class="w-24 shrink-0 text-secondary">Sous-catégorie</span>
								<select class="input-surface flex-1 cursor-pointer !py-0 text-[11px]" bind:value={editing.subId} aria-label="Sous-catégorie">
									<option value="">détection habituelle</option>
									{#each subcategoriesFor(editing.categoryId) as s (s.id)}<option value={s.id}>{s.label}</option>{/each}
								</select>
							</label>
							<div class="flex justify-end gap-2">
								<button type="button" class="btn btn-secondary btn-sm" onclick={() => (editing = null)}>Annuler</button>
								<button type="submit" class="btn btn-primary btn-sm" disabled={!editKeyword}>Enregistrer</button>
							</div>
						</form>
					{:else}
						<div class="flex min-h-[32px] items-center gap-2">
							<CategoryMark id={rule.categoryId} size={16} />
							<button type="button" class="min-w-0 flex-1 cursor-pointer text-left" title="Modifier le libellé ou la sous-catégorie ({rule.keyword})" onclick={() => startEdit(rule)}>
								<span class="block truncate hover:underline">{merchantLabel([rule.keyword])}</span>
								<span class="meta-xs block truncate">
									{#if sub}{sub.label} · {/if}{u.last ? `dernière le ${formatDateShort(u.last)}` : 'jamais appliquée'}
								</span>
							</button>
							<button
								type="button"
								class="tabular shrink-0 cursor-pointer hover:underline disabled:cursor-default disabled:no-underline"
								class:text-secondary={u.count > 0}
								style={u.count === 0 ? 'color: var(--amber);' : ''}
								title={u.count ? `Voir ces opérations (${formatEUR(u.total)})` : 'Ne range aucune opération aujourd’hui (choix manuels ou règle plus précise)'}
								disabled={u.count === 0}
								onclick={() => show(rule.keyword)}
							>
								{u.count ? `${u.count} op.` : 'sans effet'}
							</button>
							<select
								class="input-surface w-32 shrink-0 cursor-pointer !py-0 text-[11px]"
								value={pending?.keyword === rule.keyword ? pending.categoryId : rule.categoryId}
								onchange={(e) => {
									const c = e.currentTarget.value as CategoryId;
									pending = c === rule.categoryId ? null : { keyword: rule.keyword, categoryId: c };
									resetPending();
								}}
								aria-label="Catégorie de la règle {rule.keyword}"
							>
								{#each CATEGORIES as c (c.id)}<option value={c.id}>{c.label}</option>{/each}
							</select>
							<button type="button" class="shrink-0 cursor-pointer px-1 text-secondary hover:text-[var(--amber)]" title="Supprimer cette règle" aria-label="Supprimer la règle {rule.keyword}" onclick={() => remove([rule.keyword])}>✕</button>
						</div>
						{#if u.contradicted > 0 || beaten.length > 0}
							<p class="meta-xs pb-1 pl-6">
								{#if u.contradicted > 0}<span style="color: var(--amber);" title="La règle est peut-être trop large — Tu as rangé toi-même ces opérations dans une autre catégorie">{plural(u.contradicted, 'corrigée')} autrement à la main</span>{/if}{#if u.contradicted > 0 && beaten.length > 0} · {/if}{#if beaten.length > 0}<span title="Le libellé le plus précis l’emporte">plus précise que {beaten.map((b) => `« ${merchantLabel([b.keyword])} » (${getCategory(b.categoryId).label})`).join(', ')}</span>{/if}
							</p>
						{/if}
						{#if pending?.keyword === rule.keyword}
							{@const to = pending.categoryId}
							{@const fromLabel = getCategory(rule.categoryId).label}
							<div class="mb-1.5 rounded-md px-2 py-1.5" style="background-color: var(--surface-2);">
								<p>
									<b>{plural(moving.length, 'opération')}</b>{moving.length ? ` (${formatEUR(movingTotal)})` : ''} passe{moving.length > 1 ? 'nt' : ''} de {fromLabel} à <b>{getCategory(to).label}</b>{keep.size ? ` · ${keep.size} gardée${keep.size > 1 ? 's' : ''} en ${fromLabel}` : ''}{rule.subId ? ' · sous-catégorie retirée' : ''}
								</p>
								{#if budgetEffect && budgetEffect.shift >= 1}
									<p class="meta-xs mt-0.5">
										≈ {formatEUR(budgetEffect.shift)}/mois :
										<span style={budgetEffect.to.over ? 'color: var(--amber);' : ''}>{getCategory(budgetEffect.to.id).label} {formatEUR(budgetEffect.to.before)} → {formatEUR(budgetEffect.to.after)}{budgetEffect.to.budget ? ` (enveloppe ${formatEUR(budgetEffect.to.budget)})` : ''}</span>
										· {getCategory(budgetEffect.from.id).label} {formatEUR(budgetEffect.from.before)} → {formatEUR(budgetEffect.from.after)}
									</p>
								{/if}
								{#if pendingOps.length}
									{#if strip.length > 1}
										<div class="mt-1.5"><MonthStrip bars={strip} onRange={pickMonths} label="Mois à déplacer : glisse pour choisir une période, clic pour un mois" /></div>
									{/if}
									<div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
										<label class="flex items-center gap-1.5">
											<span class="text-secondary">Déplacer</span>
											<select class="input-surface cursor-pointer !py-0 text-[11px]" value={since} onchange={(e) => chooseSince(e.currentTarget.value)} aria-label="Opérations à déplacer">
												<option value="">toutes</option>
												{#each pendingMonths as m (m)}<option value={m}>à partir de {formatMonth(m).toLowerCase()}</option>{/each}
											</select>
										</label>
										<label class="flex items-center gap-1.5">
											<span class="text-secondary">garder au-dessus de</span>
											<input class="input-surface w-16 !py-0 text-right text-[11px]" inputmode="decimal" placeholder="—" bind:value={above} oninput={rebuildKeep} aria-label="Garder les opérations au-dessus de ce montant" />
											<span class="text-secondary">€</span>
										</label>
									</div>
									{#if oddOnes.length > 0}
										<p class="meta-xs mt-1">
											{#if oddKept}
												<span style="color: var(--amber);">{plural(oddOnes.length, 'opération')} au montant inhabituel gardée{oddOnes.length > 1 ? 's' : ''} d’office</span>
												· <button type="button" class="cursor-pointer hover:underline" style="color: var(--accent);" onclick={() => { oddKept = false; rebuildKeep(); }}>les déplacer aussi</button>
											{:else}
												<button type="button" class="cursor-pointer hover:underline" style="color: var(--accent);" onclick={() => { oddKept = true; rebuildKeep(); }}>Garder les {plural(oddOnes.length, 'montant')} inhabituel{oddOnes.length > 1 ? 's' : ''}</button>
											{/if}
										</p>
									{/if}
									<ul class="mt-1" aria-label="Opérations concernées">
										{#each pendingGroups as g (g.key)}
											{@const kept = g.keys.filter((k) => keep.has(k)).length}
											{@const isOpen = unfolded.has(g.key) !== pendingOps.length <= FOLD_FROM}
											<li class="border-b" style="border-color: var(--border-subtle);">
												<div class="flex min-h-[26px] items-center gap-2">
													<input
														type="checkbox"
														class="shrink-0 cursor-pointer"
														style="accent-color: var(--accent);"
														checked={kept === 0}
														indeterminate={kept > 0 && kept < g.keys.length}
														onchange={(e) => setKeep(g.keys, !e.currentTarget.checked)}
														aria-label="Déplacer tout le groupe {merchantLabel([g.key])}"
													/>
													<button type="button" class="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left" aria-expanded={isOpen} onclick={() => toggleGroup(g.key)} title={isOpen ? 'Replier' : 'Voir le détail'}>
														<span class="text-secondary" aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
														<span class="truncate font-medium" title={g.key}>{merchantLabel([g.key])}</span>
														<span class="meta-xs shrink-0">{g.ops.length} op.{kept ? ` · ${kept} gardée${kept > 1 ? 's' : ''}` : ''}</span>
													</button>
													<span class="tabular shrink-0 text-secondary">{formatEUR(g.total)}</span>
												</div>
												{#if isOpen}
													{#if g.ops.length > FOLD_FROM}
														<ul class="pb-1 pl-5">
															{#each monthsOf(g.ops) as mo (mo.month)}
																{@const mKept = mo.keys.filter((k) => keep.has(k)).length}
																{@const mOpen = unfolded.has(`${g.key}|${mo.month}`)}
																<li>
																	<div class="flex min-h-[24px] items-center gap-2">
																		<input
																			type="checkbox"
																			class="shrink-0 cursor-pointer"
																			style="accent-color: var(--accent);"
																			checked={mKept === 0}
																			indeterminate={mKept > 0 && mKept < mo.keys.length}
																			onchange={(e) => setKeep(mo.keys, !e.currentTarget.checked)}
																			aria-label="Déplacer {formatMonth(mo.month)}"
																		/>
																		<button type="button" class="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left" aria-expanded={mOpen} onclick={() => toggleGroup(`${g.key}|${mo.month}`)}>
																			<span class="text-secondary" aria-hidden="true">{mOpen ? '▾' : '▸'}</span>
																			<span>{formatMonth(mo.month)}</span>
																			<span class="meta-xs">{mo.ops.length} op.{mKept ? ` · ${mKept} gardée${mKept > 1 ? 's' : ''}` : ''}</span>
																		</button>
																		<span class="tabular shrink-0 text-secondary">{formatEUR(mo.total)}</span>
																	</div>
																	{#if mOpen}
																		<ul class="pl-5">{#each mo.ops as op (txKey(op))}{@render opRow(op)}{/each}</ul>
																	{/if}
																</li>
															{/each}
														</ul>
													{:else}
														<ul class="pb-1 pl-5">{#each g.ops as op (txKey(op))}{@render opRow(op)}{/each}</ul>
													{/if}
												{/if}
											</li>
										{/each}
									</ul>
								{/if}
								{#if narrower.length > 0}
									<div class="mt-1.5 rounded px-2 py-1" style="background-color: var(--accent-soft);">
										<p class="font-medium">Plutôt qu’une exception par opération :</p>
										{#each narrower as g (g.key)}
											<label class="flex cursor-pointer items-center gap-1.5">
												<input type="checkbox" class="cursor-pointer" style="accent-color: var(--accent);" checked={!narrowOff.has(g.key)} onchange={(e) => { const n = new Set(narrowOff); if (e.currentTarget.checked) n.delete(g.key); else n.add(g.key); narrowOff = n; }} />
												créer la règle « {merchantLabel([g.key])} » → {getCategory(rule.categoryId).label} <span class="meta-xs">({g.keys.length} op., suit les prochains imports)</span>
											</label>
										{/each}
									</div>
								{/if}
								<div class="sticky bottom-0 mt-1.5 flex justify-end gap-2 py-1" style="background-color: var(--surface-2);">
									<button type="button" class="btn btn-secondary btn-sm !py-0" onclick={() => { pending = null; resetPending(); }}>Annuler</button>
									<button type="button" class="btn btn-primary btn-sm !py-0" onclick={applyCategory}>Confirmer</button>
								</div>
							</div>
						{/if}
					{/if}
				</li>
			{:else}
				<li class="py-3 text-secondary">{rulesState.rules.length ? 'Aucune règle ne correspond.' : 'Pas encore de règle : quand tu changes la catégorie d’une opération, l’app propose d’en faire une règle.'}</li>
			{/each}
		</ul>
	</div>
</SidePanel>

<style>
	.rule {
		padding: 0 4px;
		border-bottom: 1px solid var(--border-subtle);
		border-radius: 3px;
	}

	.op-kept > :not(input) {
		opacity: 0.45;
	}

	.rule-focus {
		background-color: var(--accent-soft);
	}
</style>
