<script lang="ts">
	import { createEventDispatcher, onMount } from 'svelte';
	import { vaccinationAPI } from '$lib/api/records';
	import { attachmentsAPI } from '$lib/api/attachments';
	import { localInputToIso, toLocalInput } from '$lib/logging/format';
	import { apiError } from '$lib/logging/recent';

	export let memberId: number;

	const dispatch = createEventDispatcher<{ saved: { message: string }; error: { message: string } }>();

	let name = '';
	let when = toLocalInput();
	let notes = '';
	let busy = false;
	/** Attached after the record is created, because it needs the record's id. */
	let files: File[] = [];

	onMount(() => { when = toLocalInput(); });

	function pickFiles(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		files = Array.from(input.files ?? []);
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (!name.trim()) {
			dispatch('error', { message: 'Vaccine name is required.' });
			return;
		}
		busy = true;
		try {
			const created = await vaccinationAPI.create({ memberId, name: name.trim(), dateGiven: localInputToIso(when), notes: notes || undefined });
			// The shot has to exist before a file (immunization card, lot
			// sticker, clinic certificate) can hang off it. A failed upload must
			// never lose the recorded shot, so each file is best-effort and the
			// misses are reported rather than thrown (issue #141).
			let failed = 0;
			const id = created?.data?.vaccination?.id;
			if (files.length && id) {
				for (const file of files) {
					try {
						await attachmentsAPI.upload('vaccination', id, file);
					} catch {
						failed += 1;
					}
				}
			}
			const attachNote = failed
				? ` ${failed} of ${files.length} attachment${files.length === 1 ? '' : 's'} did not upload — the vaccine was saved.`
				: '';
			name = ''; notes = ''; files = [];
			dispatch('saved', { message: 'Vaccine recorded.' + attachNote });
		} catch (err: any) {
			dispatch('error', { message: apiError(err, 'Failed to record vaccine.') });
		} finally {
			busy = false;
		}
	}
</script>

<h3 class="text-xl font-display font-semibold mb-4">Log a Vaccine</h3>
<form on:submit={save} class="space-y-3">
	<div>
		<label for="vaccine-name" class="block text-sm font-medium text-ink-soft mb-1">Vaccine name</label>
		<input id="vaccine-name" type="text" bind:value={name} required class="w-full px-3 py-2 border border-line rounded-md" placeholder="Hepatitis B, DTaP…" />
	</div>
	<div>
		<label for="vaccine-time" class="block text-sm font-medium text-ink-soft mb-1">Date &amp; time</label>
		<input id="vaccine-time" type="datetime-local" bind:value={when} class="w-full px-3 py-2 border border-line rounded-md" />
	</div>
	<div>
		<label for="vaccine-notes" class="block text-sm font-medium text-ink-soft mb-1">Notes (optional)</label>
		<input id="vaccine-notes" type="text" bind:value={notes} class="w-full px-3 py-2 border border-line rounded-md" />
	</div>
	<div class="mb-4">
		<label for="vaccine-file" class="block text-sm font-medium text-ink-soft mb-1">Attachments (optional)</label>
		<input
			id="vaccine-file"
			type="file"
			multiple
			accept="image/*,application/pdf,.doc,.docx,.txt,.csv"
			on:change={pickFiles}
			class="w-full text-sm text-ink-soft file:mr-3 file:py-2 file:px-3 file:rounded-md file:border-0 file:bg-surface2 file:text-ink file:font-semibold"
		/>
		{#if files.length}
			<p class="text-xs text-ink-soft mt-1">{files.length} file{files.length === 1 ? '' : 's'} selected.</p>
		{/if}
		<p class="text-xs text-ink-soft mt-1">The immunization card, a lot sticker, a clinic or vet certificate. Stored encrypted with the rest of this family's data.</p>
	</div>
	<button type="submit" disabled={busy} class="w-full bg-primary text-on-primary py-3 px-4 rounded-md hover:bg-primary disabled:opacity-50 text-lg font-display font-semibold">{busy ? 'Saving…' : 'Save Vaccine'}</button>
</form>