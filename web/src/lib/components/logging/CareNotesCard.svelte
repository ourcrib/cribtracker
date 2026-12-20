<script lang="ts">
	// CareNotesCard — the timestamped quick-notes log on an asset or a home
	// (issue #127). A note is a dated observation, not a maintenance entry: it
	// never moves last-serviced or the cost rollup.
	import { createEventDispatcher } from 'svelte';
	import { assetsAPI } from '$lib/api/assets';
	import { homesAPI } from '$lib/api/homes';
	import { notify, fail } from '$lib/stores/feedback';
	import type { CareNote } from '$lib/api/types';

	export let assetId: number | null = null;
	export let homeId: number | null = null;
	export let notes: CareNote[] = [];
	export let today: string;
	export let testId = 'notes';

	const dispatch = createEventDispatcher<{ change: void }>();

	let draft = '';
	let draftDate = today;
	let editingId: number | null = null;
	let editBody = '';
	let editDate = '';
	let showAll = false;
	let saving = false;

	$: visibleNotes = showAll ? notes : notes.slice(0, 5);

	function resetDraft() {
		draft = '';
		draftDate = today;
	}

	async function save() {
		const body = draft.trim();
		if (!body) return;
		saving = true;
		try {
			const created =
				homeId !== null
					? await homesAPI.addNote(homeId, { body, notedAt: draftDate || undefined })
					: await assetsAPI.addNote(assetId ?? 0, { body, notedAt: draftDate || undefined });
			notes = [created.data.note, ...notes];
			resetDraft();
			dispatch('change');
		} catch (e: any) {
			fail(e?.response?.data?.error || 'Could not add that note.');
		} finally {
			saving = false;
		}
	}

	function keydown(event: KeyboardEvent) {
		if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') save();
	}

	function startEdit(note: CareNote) {
		editingId = note.id;
		editBody = note.body;
		editDate = note.notedAt;
	}

	function cancelEdit() {
		editingId = null;
		editBody = '';
		editDate = '';
	}

	async function saveEdit(note: CareNote) {
		const body = editBody.trim();
		if (!body) return;
		saving = true;
		try {
			await assetsAPI.updateNote(note.id, { body, notedAt: editDate || undefined });
			notes = notes.map((n) => (n.id === note.id ? { ...n, body, notedAt: editDate || n.notedAt } : n));
			cancelEdit();
			dispatch('change');
		} catch (e: any) {
			fail(e?.response?.data?.error || 'Could not update that note.');
		} finally {
			saving = false;
		}
	}

	async function remove(note: CareNote) {
		if (!window.confirm('Delete this note?')) return;
		try {
			await assetsAPI.deleteNote(note.id);
			notes = notes.filter((n) => n.id !== note.id);
			dispatch('change');
		} catch (e: any) {
			fail(e?.response?.data?.error || 'Could not delete that note.');
		}
	}
</script>

<div class="bg-surface rounded-xl shadow-sm border border-line-soft p-4" data-testid={testId}>
	<h2 class="font-display font-semibold text-lg text-ink mb-3">Notes</h2>

	<!-- Always-ready quick composer: no modal for a one-line observation. -->
	<div class="space-y-2">
		<textarea
			rows="2"
			class="w-full px-3 py-2 border border-line rounded-md bg-page text-ink text-sm"
			bind:value={draft}
			on:keydown={keydown}
			placeholder="Jot a quick note, observation, part size, or paint code…"
		></textarea>
		<div class="flex flex-wrap items-end gap-2">
			<label class="text-xs text-ink-soft">
				Date
				<input type="date" class="h-9 mt-1 px-3 border border-line rounded-md bg-page text-ink text-sm" bind:value={draftDate} />
			</label>
			<button
				type="button"
				class="h-9 px-4 rounded-md bg-primary text-on-primary text-sm font-semibold disabled:opacity-50"
				on:click={save}
				disabled={saving || !draft.trim()}
			>{saving ? 'Saving…' : 'Add note'}</button>
		</div>
	</div>

	{#if notes.length === 0}
		<p class="text-sm text-ink-soft mt-3">No quick notes yet — jot observations, part sizes, or little things to remember.</p>
	{:else}
		<ul class="grid gap-2 mt-3">
			{#each visibleNotes as note (note.id)}
				<li class="bg-surface2 border border-line-soft rounded-lg p-3" data-testid={`care-note-${note.id}`}>
					{#if editingId === note.id}
						<textarea
							rows="2"
							class="w-full px-3 py-2 border border-line rounded-md bg-page text-ink text-sm"
							bind:value={editBody}
						></textarea>
						<div class="flex flex-wrap items-end gap-2 mt-2">
							<label class="text-xs text-ink-soft">
								Date
								<input type="date" class="h-9 mt-1 px-3 border border-line rounded-md bg-page text-ink text-sm" bind:value={editDate} />
							</label>
							<button type="button" class="h-9 px-3 rounded-md bg-primary text-on-primary text-sm font-semibold" on:click={() => saveEdit(note)}>Save</button>
							<button type="button" class="h-9 px-3 rounded-md border border-line text-sm text-ink-soft hover:text-ink" on:click={cancelEdit}>Cancel</button>
						</div>
					{:else}
						<p class="text-xs text-ink-soft tabular-nums">{note.notedAt}</p>
						<p class="text-sm text-ink whitespace-pre-wrap mt-1">{note.body}</p>
						<div class="flex items-center gap-1 mt-2">
							<button type="button" class="h-9 px-3 rounded-md text-xs text-ink-soft hover:text-ink" data-testid="care-note-edit" on:click={() => startEdit(note)}>Edit</button>
							<button type="button" class="h-9 px-3 rounded-md text-xs text-ink-soft hover:text-danger-text" data-testid="care-note-delete" on:click={() => remove(note)}>Delete</button>
						</div>
					{/if}
				</li>
			{/each}
		</ul>
		{#if notes.length > 5 && !showAll}
			<button type="button" class="h-9 mt-2 px-3 rounded-md text-sm text-ink-soft hover:text-ink underline" on:click={() => (showAll = true)}>
				Show all {notes.length} notes
			</button>
		{/if}
	{/if}
</div>