<script lang="ts">
	import { vacationState, addVacation, removeVacation, updateVacation, type VacationPeriod } from '$lib/vacations.svelte';
	import { formatDate } from '$lib/format';
	import { showToast, showSuccess } from '$lib/ui.svelte';
	import { rangeLabel, suggestVacationLabel } from '$lib/rangeCalendar';
	import { floating } from '$lib/actions/floating';
	import RangeCalendar from './RangeCalendar.svelte';

	/**
	 * Calendar popover that creates or redates a holiday period (Budget page): one instance per page,
	 * opened from the Vacances block or a menu, hanging from the element given. The dates are slid on a
	 * French calendar where the other periods show as zones; the name is proposed from the month until
	 * one is typed. `editingId` tells the list which row is being redated.
	 */
	let { editingId = $bindable(null) }: { editingId?: string | null } = $props();

	interface Editor {
		id: string | null;
		start: string;
		end: string;
		label: string;
		/** The name was typed (or exists): the month suggestion no longer overwrites it. */
		named: boolean;
		anchor: HTMLElement;
	}

	let editor = $state<Editor | null>(null);
	let pop = $state<HTMLElement | null>(null);

	$effect(() => {
		editingId = editor?.id ?? null;
	});

	/** Opens the calendar for a new period under `anchor` (closes it when it is already open there). */
	export function openAdd(anchor: HTMLElement): void {
		editor = editor && editor.id === null && editor.anchor === anchor ? null : { id: null, start: '', end: '', label: '', named: false, anchor };
	}

	/** Opens the calendar on an existing period under `anchor`. */
	export function openEdit(anchor: HTMLElement, p: VacationPeriod): void {
		editor = { id: p.id, start: p.start, end: p.end, label: p.label, named: true, anchor };
	}

	/** Removes a period; its toast puts it back with its attached operations. */
	export function remove(p: VacationPeriod): void {
		const restore = removeVacation(p.id);
		showToast(`Période « ${p.label} » supprimée`, 'Annuler', restore);
	}

	function pick(start: string, end: string) {
		if (!editor) return;
		editor.start = start;
		editor.end = end;
		if (!editor.named) editor.label = suggestVacationLabel(start);
	}

	function save() {
		if (!editor || !editor.start || !editor.end) return;
		if (editor.id) {
			updateVacation(editor.id, { label: editor.label, start: editor.start, end: editor.end });
			showToast('Période modifiée');
		} else {
			const p = addVacation(editor.label, editor.start, editor.end);
			showSuccess(`Période « ${p.label} » ajoutée : les dépenses du ${formatDate(p.start)} au ${formatDate(p.end)} passent en Vacances`, 'Annuler', () => removeVacation(p.id));
		}
		editor = null;
	}

	const marks = $derived(vacationState.periods.filter((p) => p.id !== editor?.id).map((p) => ({ start: p.start, end: p.end, label: p.label })));

	/** Closing the calendar: click outside it (and outside its anchor) or Escape. */
	$effect(() => {
		if (!editor) return;
		const onDown = (e: PointerEvent) => {
			const target = e.target as Node | null;
			if (target && (pop?.contains(target) || editor?.anchor.contains(target))) return;
			editor = null;
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') editor = null;
		};
		document.addEventListener('pointerdown', onDown, true);
		document.addEventListener('keydown', onKey);
		return () => {
			document.removeEventListener('pointerdown', onDown, true);
			document.removeEventListener('keydown', onKey);
		};
	});
</script>

{#if editor}
	<div
		class="vac-pop card w-[36rem] max-w-[calc(100vw-1rem)] p-3 shadow-xl"
		role="dialog"
		aria-label={editor.id ? 'Modifier la période' : 'Nouvelle période de vacances'}
		bind:this={pop}
		use:floating={{ anchor: editor.anchor, align: 'end' }}
	>
		<p class="card-title mb-2">{editor.id ? 'Modifier la période' : 'Nouvelle période de vacances'}</p>
		<RangeCalendar start={editor.start} end={editor.end} {marks} autofocus label="Dates de la période" onselect={pick} />
		<form
			class="mt-1 flex flex-wrap items-center gap-2"
			onsubmit={(e) => {
				e.preventDefault();
				save();
			}}
		>
			<input
				type="text"
				class="input-surface min-w-0 flex-[1_1_12rem]"
				placeholder="Nom de la période"
				maxlength="40"
				value={editor.label}
				oninput={(e) => {
					if (!editor) return;
					editor.label = e.currentTarget.value;
					editor.named = true;
				}}
				aria-label="Nom de la période"
			/>
			<button type="submit" class="btn btn-primary btn-sm" disabled={!editor.start || !editor.end} title={editor.start ? rangeLabel(editor.start, editor.end) : 'Glisse d’abord sur les jours'}>
				{editor.id ? 'Enregistrer' : 'Créer'}
			</button>
			<button type="button" class="btn btn-secondary btn-sm" onclick={() => (editor = null)}>Annuler</button>
		</form>
	</div>
{/if}

<style>
	.vac-pop {
		animation: vac-pop 150ms ease-out backwards;
	}
	@keyframes vac-pop {
		from {
			opacity: 0;
			transform: translateY(-4px);
		}
	}
</style>
