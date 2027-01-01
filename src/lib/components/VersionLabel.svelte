<script lang="ts">
	import { uiState } from '$lib/ui.svelte';
	import { VERSION, hasUnseen } from '$lib/changelog.svelte';

	/**
	 * The running version (#242), a small button that opens « Nouveautés »; an accent dot while the
	 * notes of this version have not been opened on this device. Each bar passes its own look.
	 */
	let { class: cls = '' }: { class?: string } = $props();
</script>

<button
	type="button"
	class="version-label relative cursor-pointer tabular {cls}"
	class:on={uiState.changelogOpen}
	aria-expanded={uiState.changelogOpen}
	aria-label="Version {VERSION} : voir les nouveautés{hasUnseen() ? ' (non lues)' : ''}"
	title="Nouveautés de la version {VERSION}"
	data-panel-toggle
	onclick={() => (uiState.changelogOpen = !uiState.changelogOpen)}
>
	{VERSION}{#if hasUnseen()}<span class="version-dot" aria-hidden="true"></span>{/if}
</button>

<style>
	.version-dot {
		position: absolute;
		top: 0;
		right: -5px;
		width: 5px;
		height: 5px;
		border-radius: 9999px;
		background-color: var(--accent);
	}
</style>
