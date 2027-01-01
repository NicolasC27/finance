<script lang="ts">
	import { persistJson } from '$lib/storage';
	import { todayIso } from '$lib/rangeCalendar';
	import { reviewWeek } from '$lib/weeklyReview';
	import WeeklyReview from './WeeklyReview.svelte';

	/**
	 * Entry of the « Revue de la semaine » on the home page (#320): always there, lit with a dot from
	 * Saturday until the review of the week has been opened.
	 */
	const KEY = 'budget:review-seen';
	const read = (): string => {
		try {
			return (JSON.parse(localStorage.getItem(KEY) ?? '""') as string) || '';
		} catch {
			return '';
		}
	};
	let seen = $state(read());
	let open = $state(false);
	/** The day, read again when the app comes back into view (a page left open overnight). */
	let today = $state(todayIso());
	const week = $derived(reviewWeek(today));
	const weekend = $derived([0, 6].includes(new Date(`${today}T12:00:00Z`).getUTCDay()));
	const due = $derived(weekend && seen !== week);

	$effect(() => {
		const refresh = () => (today = todayIso());
		document.addEventListener('visibilitychange', refresh);
		window.addEventListener('focus', refresh);
		return () => {
			document.removeEventListener('visibilitychange', refresh);
			window.removeEventListener('focus', refresh);
		};
	});

	/** Opened on a weekday, the review does not count as seen: the weekend dot still announces the week's end. */
	function show() {
		today = todayIso();
		open = true;
		if (!weekend) return;
		seen = week;
		persistJson(KEY, week);
	}
</script>

<button type="button" class="pill" class:due title={due ? 'Ta revue de la semaine est prête : 5 cartes, une minute' : 'Revue de la semaine : 5 cartes, une minute'} onclick={show}>
	{#if due}<span class="dot" aria-hidden="true"></span>{/if}
	<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="3" /><path d="M9 8h6M9 12h6M9 16h3" /></svg>
	Revue de la semaine
</button>
{#if open}<WeeklyReview onClose={() => (open = false)} />{/if}

<style>
	.pill {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.25rem 0.7rem;
		border: 1px solid var(--hairline);
		border-radius: 999px;
		font-size: 12px;
		color: var(--text-2);
		cursor: pointer;
		white-space: nowrap;
	}
	.pill:hover,
	.pill.due {
		color: var(--accent);
		border-color: color-mix(in srgb, var(--accent) 45%, var(--hairline));
	}
	.pill.due {
		background-color: var(--accent-soft);
	}
	.dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background-color: var(--accent);
	}
</style>
