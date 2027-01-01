<script lang="ts">
	import { applyPreset, currentPreset, setTxDisplay, TX_DISPLAY_OPTIONS, TX_GROUPS, TX_PRESETS, txDisplay, type TxFlag } from '$lib/txDisplay.svelte';
	import type { Snippet } from 'svelte';
	import PayIcon from './PayIcon.svelte';

	/**
	 * « Affichage » of Transactions (#331): presets on top, a sample row whose parts switch their
	 * setting on a click (a part turned off stays faded, to click it back), then every setting as a
	 * short toggle in three groups, the explanation in its tooltip.
	 */
	const preset = $derived(currentPreset(txDisplay));
	const flip = (k: TxFlag) => setTxDisplay({ [k]: !txDisplay[k] });
	const tip = (on: boolean, what: string) => `${what}\nClic : ${on ? 'masquer' : 'afficher'}`;
</script>

{#snippet part(k: TxFlag, on: boolean, what: string, cls: string, content: Snippet)}
	<button type="button" class="s-el {cls}" class:off={!on} title={cls === 'cat' || cls === 'amt' ? what : tip(on, what)} aria-pressed={on} onclick={() => flip(k)}>{@render content()}</button>
{/snippet}

<div class="presets" role="group" aria-label="Modèles d’affichage">
	{#each TX_PRESETS as p (p.id)}
		<button type="button" class="preset" class:on={preset === p.id} aria-pressed={preset === p.id} title={p.title} onclick={() => applyPreset(p.id)}>{p.label}</button>
	{/each}
	<span class="preset perso" class:on={preset === 'perso'} title="Tes propres réglages">Perso</span>
</div>

<p class="meta-xs mt-3 mb-1">Clique sur un élément de l’exemple pour l’afficher ou le masquer</p>
<div class="sample" aria-label="Exemple de ligne">
	{#snippet dayHead()}<span class="day">Vendredi 3 octobre <span class="soft">−84,83 €</span></span>{/snippet}
	{@render part('dayHeaders', txDisplay.dayHeaders, 'En-tête par jour', 'day-wrap', dayHead)}
	<div class="s-row">
		{#snippet edge()}<span class="edge-bar"></span>{/snippet}
		{@render part('newMarks', txDisplay.newMarks, 'Liseré des nouvelles opérations', 'edge', edge)}
		{#if !txDisplay.dayHeaders}<span class="date">3 oct.</span>{/if}
		{#snippet pay()}<PayIcon method="carte" size={11} />{/snippet}
		{@render part('paymentIcon', txDisplay.paymentIcon, 'Moyen de paiement', 'pay', pay)}
		<span class="name">Lidl</span>
		{#snippet rec()}↻{/snippet}
		{@render part('recurringMark', txDisplay.recurringMark, 'Repère des prélèvements récurrents', 'rec', rec)}
		{#snippet badge()}<span class="badge">••2345</span>{/snippet}
		{@render part('smartBadges', !txDisplay.smartBadges, 'Badge du compte principal', '', badge)}
		<span class="grow"></span>
		{#snippet cat()}{#if txDisplay.categoryText}<span class="cat-dot"></span>Alimentation{:else}<span class="select">Alimentation ▾</span>{/if}{/snippet}
		{@render part('categoryText', true, txDisplay.categoryText ? 'Catégorie en texte (clic : en liste)' : 'Catégorie en liste (clic : en texte)', 'cat', cat)}
		{#snippet amount()}{#if txDisplay.oneAmount}−63,23 €{:else}<span class="two">−63,23 €</span><span class="two soft">—</span>{/if}{/snippet}
		{@render part('oneAmount', true, txDisplay.oneAmount ? 'Une seule colonne de montant (clic : Débit et Crédit)' : 'Débit et Crédit (clic : une seule colonne)', 'amt', amount)}
	</div>
	{#snippet bal()}<span class="soft">solde 1 240,00 €</span>{/snippet}
	{@render part('endBalance', txDisplay.endBalance, 'Solde en fin de journée (un seul compte affiché)', 'bal', bal)}
</div>

{#each TX_GROUPS as g (g.id)}
	<p class="group">{g.label}</p>
	<div class="toggles">
		{#each TX_DISPLAY_OPTIONS.filter((o) => o.group === g.id) as o (o.key)}
			<button type="button" class="tog" class:on={txDisplay[o.key]} aria-pressed={txDisplay[o.key]} title={o.hint} onclick={() => flip(o.key)}><span class="dot" aria-hidden="true"></span>{o.label}</button>
		{/each}
	</div>
{/each}

<style>
	.presets {
		display: flex;
		overflow: hidden;
		border: 1px solid var(--hairline);
		border-radius: 999px;
	}
	.preset {
		flex: 1;
		padding: 0.3rem 0.4rem;
		font-size: 11.5px;
		font-weight: 500;
		text-align: center;
		color: var(--text-2, var(--text-secondary));
		cursor: pointer;
	}
	.preset + .preset {
		border-left: 1px solid var(--hairline);
	}
	.preset.on {
		color: var(--accent);
		background-color: var(--accent-soft);
	}
	.preset.perso {
		cursor: default;
	}
	.sample {
		padding: 0.4rem 0.5rem;
		border: 1px dashed var(--hairline);
		border-radius: 10px;
		font-size: 12px;
	}
	.s-row {
		display: flex;
		align-items: center;
		gap: 4px;
		min-height: 26px;
		white-space: nowrap;
	}
	.s-el {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 1px 3px;
		border-radius: 5px;
		cursor: pointer;
		transition: opacity var(--motion-fast, 120ms) ease;
	}
	.s-el:hover {
		outline: 1px dashed var(--accent);
	}
	.s-el.off {
		opacity: 0.28;
	}
	.day {
		font-weight: 600;
	}
	.edge-bar {
		display: block;
		width: 3px;
		height: 18px;
		border-radius: 2px;
		background-color: var(--accent);
	}
	.date {
		color: var(--text-secondary);
	}
	.name {
		font-weight: 500;
	}
	.rec,
	.pay {
		color: var(--text-secondary);
	}
	.badge {
		padding: 0 5px;
		border-radius: 999px;
		font-size: 10px;
		background-color: var(--surface-2);
	}
	.grow {
		flex: 1;
	}
	.cat-dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background-color: #b07a45;
	}
	.select {
		padding: 0 5px;
		border: 1px solid var(--hairline);
		border-radius: 5px;
	}
	.two {
		min-width: 3.6rem;
		text-align: right;
	}
	.soft {
		color: var(--text-secondary);
	}
	.group {
		margin: 0.7rem 0 0.3rem;
		font-size: 10.5px;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: var(--text-secondary);
	}
	.toggles {
		display: flex;
		flex-wrap: wrap;
		gap: 5px;
	}
	.tog {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 0.2rem 0.55rem;
		border: 1px solid var(--hairline);
		border-radius: 999px;
		font-size: 11.5px;
		color: var(--text-secondary);
		cursor: pointer;
	}
	.tog .dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		border: 1px solid currentColor;
	}
	.tog.on {
		color: var(--accent);
		border-color: color-mix(in srgb, var(--accent) 45%, transparent);
		background-color: var(--accent-soft);
	}
	.tog.on .dot {
		background-color: currentColor;
	}
</style>
