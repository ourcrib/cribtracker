<script lang="ts">
	// The per-member attachment browser (issue #141). Every file for one member
	// in one list — a record's scan, a vaccine's card, a standalone profile
	// document — searchable across filename, OCR text and the parent record, with
	// a source/type filter, in-app preview, OCR retry and an "Edit record" jump.
	//
	// Avatars are never shown here: the API already excludes the member's
	// portrait marker, so this list holds real subject files and record files.
	import { createEventDispatcher } from 'svelte';
	import { attachmentsAPI } from '$lib/api/attachments';
	import {
		feedingAPI, diaperAPI, sleepAPI, growthAPI, milestoneAPI,
		vaccinationAPI, moodAPI, journalAPI, vitalsAPI, solidsAPI,
	} from '$lib/api/records';
	import type { AttachmentMeta } from '$lib/api/types';
	import { CATEGORIES } from '$lib/shared';
	import { formatFileSize } from '$lib/attachments/viewer';
	import { attachmentFileType, matchesFilter, matchedOcrExcerpt } from '$lib/attachments/browser';
	import { DEFAULT_OCR_LANGUAGE, OCR_LANGUAGES, ocrLanguageLabel } from '$lib/ocrLanguages';
	import { zonedOptions } from '$lib/logging/format';
	import AttachmentPreview from '$lib/components/AttachmentPreview.svelte';
	import RecordEditModal from '$lib/components/RecordEditModal.svelte';
	import { Search, Upload, PenLine, Trash2 } from 'lucide-svelte';

	export let memberId: number | null = null;
	export let memberName = '';

	const dispatch = createEventDispatcher<{ changed: void }>();

	let attachments: AttachmentMeta[] = [];
	let loading = false;
	let error = '';

	let query = '';
	let sourceFilter = '';
	let typeFilter = '';

	// Preview and edit state.
	let editingKind = '';
	let editingRecord: any = null;
	let editOpen = false;
	let editLoading = false;

	// OCR retry state, per-file, kept local to the browser.
	let retryId: number | null = null;
	let retryLanguage = DEFAULT_OCR_LANGUAGE;
	let retrying = false;
	let retryNote = '';

	async function load() {
		if (!memberId) {
			attachments = [];
			return;
		}
		loading = true;
		error = '';
		try {
			const res = await attachmentsAPI.listForMember(memberId);
			attachments = res.data.attachments ?? [];
		} catch (e: any) {
			error = e?.response?.data?.error || 'Could not load files.';
			attachments = [];
		} finally {
			loading = false;
		}
	}

	$: if (memberId) load();

	// Source options: the ref types actually present, so a dropdown never lists
	// a source the member has no files for. A native select, not a pill row.
	$: sourceOptions = [...new Set(attachments.map((a) => a.refType))].sort();

	// File type options: image / pdf / document / other, decided from the
	// content type, again listed only when present.
	$: typeOptions = [...new Set(attachments.map((a) => attachmentFileType(a)))].sort();

	function sourceLabel(refType: string): string {
		switch (refType) {
			case 'feeding': return 'Feeding';
			case 'diaper': return 'Diaper';
			case 'sleep': return 'Sleep';
			case 'growth': return 'Growth';
			case 'event': return 'Event';
			case 'milestone': return 'Event';
			case 'vaccination': return 'Vaccine';
			case 'mood': return 'Mood';
			case 'journal': return 'Journal';
			case 'vital': return 'Vital';
			case 'solid_meal': return 'Solid meal';
			case 'subject': return 'Profile';
			default: return refType;
		}
	}

	function typeLabel(t: string): string {
		switch (t) {
			case 'image': return 'Image';
			case 'pdf': return 'PDF';
			case 'document': return 'Document';
			default: return 'Other';
		}
	}

	// The filter applies source + type + the substring query over each file's
	// haystack (filename + OCR text + parent record), computed in browser.ts.
	$: visibleFilter = { query, source: sourceFilter, fileType: typeFilter };
	$: filtered = attachments.filter((a) => matchesFilter(a, visibleFilter));

	// --- standalone member upload -------------------------------------------------
	let uploading = false;
	let uploadNote = '';

	async function onUpload(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const chosen = Array.from(input.files ?? []);
		input.value = '';
		if (!chosen.length || !memberId) return;
		uploading = true;
		uploadNote = '';
		let failed = 0;
		for (const file of chosen) {
			try {
				await attachmentsAPI.upload('subject', memberId, file);
			} catch {
				failed += 1;
			}
		}
		uploading = false;
		uploadNote = failed
			? `${failed} of ${chosen.length} file${chosen.length === 1 ? '' : 's'} did not upload.`
			: '';
		await load();
	}

	// --- preview & remove ---------------------------------------------------------
	// Preview opens through `AttachmentPreview` below: it renders a decrypted
	// thumbnail for an image and a name card for anything else, and its own
	// in-app viewer steps across the filtered list. Removal is the row's Trash2
	// button, confirm-guarded like the asset gallery.
	async function removeAttachment(a: AttachmentMeta): Promise<boolean> {
		if (!window.confirm(`Remove ${a.filename ?? 'this file'}?`)) return false;
		try {
			await attachmentsAPI.remove(a.id);
			await load();
			dispatch('changed');
			return true;
		} catch {
			return false;
		}
	}

	// --- OCR ----------------------------------------------------------------------
	function isSearchable(a: AttachmentMeta): boolean {
		return a.ocrStatus === 'done' && !!a.ocrText;
	}

	function ocrBadge(a: AttachmentMeta): string {
		if (isSearchable(a)) return `Searchable · ${ocrLanguageLabel(a.ocrLanguage) || 'English'}`;
		switch (a.ocrStatus) {
			case 'empty': return 'No words found';
			case 'unavailable': return 'Reader unavailable';
			case 'failed': return 'Could not read';
			default: return 'Not searchable';
		}
	}

	function openOcr(a: AttachmentMeta) {
		if (retryId === a.id) {
			retryId = null;
			return;
		}
		retryId = a.id;
		retryLanguage = a.ocrLanguage ?? DEFAULT_OCR_LANGUAGE;
		retryNote = '';
	}

	async function retryOcr(a: AttachmentMeta) {
		if (retrying) return;
		retrying = true;
		retryNote = '';
		try {
			await attachmentsAPI.retryOcr(a.id, retryLanguage);
			retryNote = 'Text recovery retried.';
			retryId = null;
			await load();
		} catch (e: any) {
			retryNote = e?.response?.data?.error || 'Could not re-run OCR.';
		} finally {
			retrying = false;
		}
	}

	// --- Edit record --------------------------------------------------------------
	// Map a summary's kind to the right getById client and modal kind. A pump is
	// a feeding row with type 'pump', decided once the full row is in hand.
	function modalKindFor(kind: string, row: any): string {
		if (kind === 'feeding') return row?.type === 'pump' ? 'pumping' : 'feeding';
		return kind;
	}

	async function fetchRecord(kind: string, id: number): Promise<any | null> {
		switch (kind) {
			case 'feeding': return (await feedingAPI.getById(id)).data.feeding ?? null;
			case 'diaper': return (await diaperAPI.getById(id)).data.diaper ?? null;
			case 'sleep': return (await sleepAPI.getById(id)).data.sleep ?? null;
			case 'growth': return (await growthAPI.getById(id)).data.growth ?? null;
			case 'milestone': return (await milestoneAPI.getById(id)).data.milestone ?? null;
			case 'vaccine': return (await vaccinationAPI.getById(id)).data.vaccination ?? null;
			case 'mood': return (await moodAPI.getById(id)).data.mood ?? null;
			case 'journal': return (await journalAPI.getById(id)).data.entry ?? null;
			case 'vital': return (await vitalsAPI.getById(id)).data.vital ?? null;
			case 'solid': return (await solidsAPI.getById(id)).data.meal ?? null;
			default: return null;
		}
	}

	async function editRecord(a: AttachmentMeta) {
		if (!a.record || !a.record.kind || !a.refId) return;
		editLoading = true;
		try {
			const row = await fetchRecord(a.record.kind, Number(a.refId));
			if (!row) return;
			editingKind = modalKindFor(a.record.kind, row);
			editingRecord = row;
			editOpen = true;
		} catch {
			// A missing record simply does not open; the file list is unaffected.
		} finally {
			editLoading = false;
		}
	}

	function onEditSaved() {
		editOpen = false;
		editingRecord = null;
		load();
		dispatch('changed');
	}

	function onEditAttachmentsChanged() {
		load();
		dispatch('changed');
	}

	// --- misc ---------------------------------------------------------------------
	function occurredLabel(iso: string | null): string {
		if (!iso) return '';
		const d = new Date(iso);
		if (isNaN(d.getTime())) return '';
		return d.toLocaleDateString(undefined, zonedOptions({ month: 'short', day: 'numeric', year: 'numeric' }));
	}

	function parentLabel(a: AttachmentMeta): string {
		if (!a.record) return memberName || 'Profile';
		// The first non-empty of label and summary; a feeding or diaper has
		// neither a title nor free text worth a name, so fall back to its kind.
		const name = [a.record.label, a.record.summary].filter((p): p is string => !!p)[0];
		return name ?? a.record.kind;
	}

	function parentKindLabel(a: AttachmentMeta): string {
		if (!a.record) return 'Profile file';
		const cat = CATEGORIES.find((c) => c.id === a.record!.category);
		return cat?.label ?? a.record.category ?? a.record.kind;
	}
</script>

<div class="bg-surface rounded-xl shadow-sm border border-line-soft p-4" data-testid="member-attachment-browser">
	<div class="flex items-center justify-between gap-3 mb-4">
		<h3 class="text-lg font-display font-semibold">Files</h3>
		<label class="text-sm font-semibold text-accent cursor-pointer inline-flex items-center gap-1.5">
			<Upload class="w-4 h-4" aria-hidden="true" />
			{uploading ? 'Uploading…' : 'Add file'}
			<input type="file" class="sr-only" multiple accept="image/*,application/pdf,.doc,.docx,.txt,.csv" on:change={onUpload} disabled={uploading || !memberId} />
		</label>
	</div>

	{#if uploadNote}<p class="text-xs text-ink-soft mb-3">{uploadNote}</p>{/if}

	<div class="flex flex-col gap-3 mb-4">
		<div class="relative">
			<Search class="w-4 h-4 text-ink-soft absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
			<input
				type="search"
				bind:value={query}
				placeholder="Search files, text, or record names"
				aria-label="Search files"
				class="w-full h-11 pl-9 pr-3 rounded-md border border-line bg-page text-ink text-sm"
				data-testid="member-file-search"
			/>
		</div>
		<div class="grid grid-cols-2 gap-3">
			<label class="flex flex-col text-xs text-ink-soft">
				<span class="mb-1 font-medium">Source</span>
				<select bind:value={sourceFilter} class="w-full h-9 px-3 border border-line rounded-md bg-surface text-ink text-sm" data-testid="member-file-source">
					<option value="">All sources</option>
					{#each sourceOptions as opt}
						<option value={opt}>{sourceLabel(opt)}</option>
					{/each}
				</select>
			</label>
			<label class="flex flex-col text-xs text-ink-soft">
				<span class="mb-1 font-medium">File type</span>
				<select bind:value={typeFilter} class="w-full h-9 px-3 border border-line rounded-md bg-surface text-ink text-sm" data-testid="member-file-type">
					<option value="">All types</option>
					{#each typeOptions as opt}
						<option value={opt}>{typeLabel(opt)}</option>
					{/each}
				</select>
			</label>
		</div>
	</div>

	{#if loading}
		<p class="py-6 text-center text-ink-soft text-sm">Loading files…</p>
	{:else if error}
		<p class="py-6 text-center text-danger-text text-sm">{error}</p>
	{:else if filtered.length === 0}
		<p class="py-6 text-center text-ink-soft text-sm">
			{attachments.length === 0 ? 'No files yet — add a health card, vaccination booklet, or certificate.' : 'No files match your search.'}
		</p>
	{:else}
		<ul class="divide-y divide-line-soft">
			{#each filtered as a (a.id)}
				<li class="py-3 flex items-start gap-3">
					<AttachmentPreview attachment={a} variant="thumb" attachments={filtered} />
					<div class="flex-1 min-w-0">
						{#if attachmentFileType(a) === 'image'}
							<span class="font-medium text-ink text-sm truncate block">{a.filename ?? 'Image'}</span>
						{/if}
						<p class="text-xs text-ink-soft truncate">
							{parentKindLabel(a)} · {parentLabel(a)}
							{#if a.record?.occurredAt} · {occurredLabel(a.record.occurredAt)}{/if}
						</p>
						{#if matchedOcrExcerpt(a, query)}
							<p class="text-xs text-ink-soft italic mt-0.5 line-clamp-2">…{matchedOcrExcerpt(a, query)}</p>
						{/if}
						<div class="mt-1 flex items-center gap-2 flex-wrap">
							<span class="text-[11px] text-ink-soft">{formatFileSize(a.size)}</span>
							<button
								type="button"
								on:click={() => openOcr(a)}
								class="text-[11px] px-1.5 py-0.5 rounded border border-line-soft text-ink-soft underline"
								title="Show read text, or re-run it in another language"
								data-testid={`member-file-ocr-${a.id}`}
							>{retryId === a.id ? 'Hide text' : ocrBadge(a)}</button>
						</div>
						{#if retryId === a.id}
							<div class="mt-2 bg-surface2 border border-line-soft rounded-md p-2">
								{#if a.ocrText}
									<pre class="text-xs text-ink-soft whitespace-pre-wrap max-h-24 overflow-y-auto">{a.ocrText}</pre>
								{/if}
								<div class="flex flex-wrap items-end gap-2 mt-2">
									<label class="flex flex-col text-[11px] text-ink-soft">
										<span class="mb-1">Retry OCR in</span>
										<select
											bind:value={retryLanguage}
											class="h-9 px-3 border border-line rounded-md bg-surface text-ink text-sm disabled:opacity-50"
											disabled={retrying}
											data-testid={`member-file-ocr-language-${a.id}`}
										>
											{#each OCR_LANGUAGES as lang}
												<option value={lang.code}>{lang.label}</option>
											{/each}
										</select>
									</label>
									<button
										type="button"
										on:click={() => retryOcr(a)}
										class="h-9 bg-primary text-on-primary px-3 rounded-md font-semibold text-sm disabled:opacity-50"
										disabled={retrying}
										data-testid={`member-file-ocr-retry-${a.id}`}
									>{retrying ? 'Running…' : 'Retry OCR'}</button>
								</div>
								{#if retryNote}<p class="text-[11px] text-ink-soft mt-1">{retryNote}</p>{/if}
							</div>
						{/if}
					</div>
					<div class="flex items-center gap-1 shrink-0">
						{#if a.record && a.record.kind}
							<button
								type="button"
								on:click={() => editRecord(a)}
								disabled={editLoading}
								class="shrink-0 inline-flex items-center gap-1 h-9 px-3 rounded-md text-xs font-semibold text-accent hover:bg-surface2 disabled:opacity-50"
								data-testid={`member-file-edit-${a.id}`}
							>
								<PenLine class="w-3.5 h-3.5" aria-hidden="true" />
								Edit record
							</button>
						{/if}
						<button
							type="button"
							on:click={() => removeAttachment(a)}
							class="h-9 w-9 inline-flex items-center justify-center rounded-md text-danger-text hover:bg-surface2"
							aria-label={`Remove ${a.filename ?? 'file'}`}
							data-testid={`member-file-remove-${a.id}`}
						>
							<Trash2 class="w-4 h-4" aria-hidden="true" />
						</button>
					</div>
				</li>
			{/each}
		</ul>
	{/if}
</div>

<RecordEditModal
	bind:open={editOpen}
	kind={editingKind}
	record={editingRecord}
	on:saved={onEditSaved}
	on:attachmentschanged={onEditAttachmentsChanged}
/>