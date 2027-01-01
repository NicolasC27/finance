<script lang="ts">
	import { cleanQuery, placeLabel, QUERY_RULE, type Place } from '$lib/weather';
	import { findPlaces, setPlace, weatherState } from '$lib/weather.svelte';
	import { describeFailure } from '$lib/localApi';

	/**
	 * Réglages › Connexions › Météo: the town whose weather the home page shows. A name typed here is looked up
	 * through the local server (Open-Meteo geocoding), one of the places found is chosen,
	 * « Retirer » forgets it and stops every call. Answers to an older search are ignored.
	 */
	let query = $state('');
	let places = $state<Place[]>([]);
	let searching = $state(false);
	let failure = $state('');
	let input = $state<HTMLInputElement | null>(null);
	let timer: ReturnType<typeof setTimeout> | null = null;
	let seq = 0;

	function cancelSearch() {
		if (timer) clearTimeout(timer);
		timer = null;
		seq++;
		searching = false;
	}

	function onInput() {
		cancelSearch();
		failure = '';
		places = [];
		const q = query.trim();
		if (q.length < 2) return;
		if (!cleanQuery(q)) {
			failure = QUERY_RULE;
			return;
		}
		timer = setTimeout(() => void search(q), 350);
	}

	async function search(q: string) {
		const id = ++seq;
		searching = true;
		try {
			const found = await findPlaces(q);
			if (id !== seq) return;
			places = found;
			if (!found.length) failure = 'Aucune ville trouvée.';
		} catch (e) {
			if (id !== seq) return;
			places = [];
			failure = describeFailure(e);
		} finally {
			if (id === seq) searching = false;
		}
	}

	function choose(place: Place) {
		cancelSearch();
		setPlace(place);
		query = '';
		places = [];
		failure = '';
		input?.focus();
	}

	$effect(() => () => cancelSearch());
</script>

<div class="mt-1">
	<div class="flex items-center gap-2 py-1">
		<span class="h-[7px] w-[7px] shrink-0 rounded-full" style="background-color: {weatherState.place ? (weatherState.error ? 'var(--amber)' : 'var(--gain)') : 'var(--text-3)'};" aria-hidden="true"></span>
		<span id="settings-weather" title="Météo en haut de l'accueil, toutes les 30 min — Open-Meteo reçoit le nom tapé puis les coordonnées seules, sans compte">Météo</span>
		<span class="meta-xs min-w-0 flex-1 truncate" style={weatherState.error ? 'color: var(--amber);' : ''} title={weatherState.error ? `Météo indisponible : ${weatherState.error}${weatherState.weather ? ' — dernière lecture gardée' : ''}` : undefined}>{weatherState.place ? placeLabel(weatherState.place) : 'Aucune ville'}</span>
		{#if weatherState.place}<button type="button" class="btn btn-secondary btn-sm shrink-0" onclick={() => setPlace(null)}>Retirer</button>{/if}
	</div>
	<input
		type="search"
		class="input-surface mt-1 w-full"
		placeholder={weatherState.place ? 'Changer de ville…' : 'Nom de la ville…'}
		aria-labelledby="settings-weather"
		bind:this={input}
		bind:value={query}
		oninput={onInput}
		autocomplete="off"
	/>
	{#if searching}
		<p class="meta-xs mt-1">Recherche…</p>
	{:else if failure}
		<p class="meta-xs mt-1" style="color: var(--amber);">{failure}</p>
	{:else if places.length}
		<ul class="mt-1.5 flex flex-col gap-1" aria-label="Villes trouvées">
			{#each places as place, i (i)}
				<li>
					<button type="button" class="press w-full cursor-pointer rounded-md px-2 py-1 text-left text-[13px] transition-colors hover:bg-[var(--surface-hover)]" onclick={() => choose(place)}>{placeLabel(place)}</button>
				</li>
			{/each}
		</ul>
	{/if}
</div>
