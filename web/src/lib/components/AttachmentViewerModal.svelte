<script lang="ts">
	// The in-app attachment viewer (issue #133). Tapping a file opens this
	// dialog — an inline preview first, with Download as the only action that
	// actually saves the file — instead of the old behaviour of a bare body
	// click silently firing an <a download> or a window.open.
	//
	// Every file's bytes come through the authenticated client (a plain <img>
	// or <iframe> src would send no Authorization header and the API answers
	// 401), so this fetches the current file on demand and keeps the object
	// URL for exactly as long as it is on screen.
	import { createEventDispatcher, onDestroy, onMount } from 'svelte';
	import { attachmentsAPI } from '$lib/api/attachments';
	import type { AttachmentMeta } from '$lib/api/types';
	import {
		TEXT_PREVIEW_LIMIT_BYTES,
		attachmentPreviewKind,
		clampIndex,
		formatFileSize,
		indexOfAttachment,
		triggerBlobDownload,
		typedBlob,
	} from '$lib/attachments/viewer';
	import { ChevronLeft, ChevronRight, Download, ExternalLink, FileText, Trash2, X } from 'lucide-svelte';

	export let attachments: AttachmentMeta[] = [];
	// The file to open first. Falls back to the head of the list when omitted
	// or when the id is not among `attachments`.
	export let startId: number | null = null;
	// When set, the viewer offers a Remove action (editable galleries only).
	export let allowRemove = false;

	const dispatch = createEventDispatcher<{
		close: void;
		remove: { attachment: AttachmentMeta };
	}>();

	let dialogEl: HTMLDivElement;

	// Which file is showing. A writable index so Prev/Next can step. It is
	// seeded from `startId` exactly once per open (see the reactive block
	// below) and clamped when the list length changes, but a parent passing a
	// fresh `attachments` array must not snap the selection back to `startId`.
	let current = 0;
	let seededStartId: number | null | undefined = undefined;
	$: if (startId !== seededStartId) {
		seededStartId = startId;
		current = clampIndex(startId != null ? indexOfAttachment(attachments, startId) : 0, attachments.length);
	}
	$: current = clampIndex(current, attachments.length);

	$: attachment = attachments[current] ?? null;
	$: kind = attachment ? attachmentPreviewKind(attachment) : 'other';
	$: kindLabel = attachment ? String(attachment.contentType || 'file') : 'file';

	let objectUrl: string | null = null;
	let loading = false;
	let failed = false;
	// The decoded text preview; null while loading or for non-text files.
	let textContent: string | null = null;
	// Whether the text file was cut off at the preview limit, so the note says
	// to download the full file.
	let textTruncated = false;

	function revoke() {
		if (objectUrl) {
			URL.revokeObjectURL(objectUrl);
			objectUrl = null;
		}
	}

	// A monotonically increasing token so a superseded fetch (rapid Prev/Next)
	// can never clobber the newer file's state.
	let loadToken = 0;

	async function loadAttachment(a: AttachmentMeta) {
		const token = ++loadToken;
		// The kind is decided from this file alone — the reactive `kind` could
		// change to the next file across the await below (rapid Prev/Next).
		const aKind = attachmentPreviewKind(a);
		revoke();
		loading = true;
		failed = false;
		textContent = null;
		textTruncated = false;
		try {
			const res = await attachmentsAPI.file(a.id);
			if (token !== loadToken) return;
			const blob = typedBlob(res.data as Blob, a.contentType);
			objectUrl = URL.createObjectURL(blob);
			if (aKind === 'text') {
				textTruncated = blob.size > TEXT_PREVIEW_LIMIT_BYTES;
				textContent = await blob.slice(0, TEXT_PREVIEW_LIMIT_BYTES).text();
			}
		} catch {
			if (token !== loadToken) return;
			failed = true;
		} finally {
			if (token === loadToken) loading = false;
		}
	}

	$: if (attachment) {
		void loadAttachment(attachment);
	}

	function prev() {
		current = clampIndex(current - 1, attachments.length);
	}

	function next() {
		current = clampIndex(current + 1, attachments.length);
	}

	function openInNewTab() {
		if (!objectUrl) return;
		window.open(objectUrl, '_blank', 'noopener,noreferrer');
	}

	function download() {
		if (!objectUrl || !attachment) return;
		triggerBlobDownload(objectUrl, attachment.filename ?? 'file');
	}

	function requestRemove() {
		if (!attachment) return;
		dispatch('remove', { attachment });
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			event.preventDefault();
			dispatch('close');
		} else if (event.key === 'ArrowLeft') {
			event.preventDefault();
			if (attachments.length > 1) prev();
		} else if (event.key === 'ArrowRight') {
			event.preventDefault();
			if (attachments.length > 1) next();
		}
	}

	onMount(() => {
		// Stop the page scrolling behind the dialog while it is open.
		const previous = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		dialogEl?.focus();
		return () => {
			document.body.style.overflow = previous;
		};
	});

	onDestroy(revoke);
</script>

<svelte:window on:keydown={onKeydown} />

<div class="fixed inset-0 z-[70] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Attachment preview" data-testid="attachment-viewer">
	<button type="button" class="absolute inset-0 bg-ink/40" aria-label="Close preview" on:click={() => dispatch('close')}></button>

	<div
		bind:this={dialogEl}
		tabindex="-1"
		class="relative flex flex-col w-full max-w-2xl max-h-[90vh] bg-surface rounded-xl shadow-card border border-line focus:outline-none"
	>
		<!-- Header -->
		<div class="flex items-center justify-between gap-3 px-4 py-3 border-b border-line-soft">
			<div class="min-w-0">
				<p class="font-display font-semibold text-ink truncate">{attachment?.filename ?? 'File'}</p>
				<p class="text-xs text-ink-soft">
					{attachment ? formatFileSize(attachment.size) : ''}{attachment && attachment.size ? ' · ' : ''}{kindLabel}
				</p>
			</div>
			<button
				type="button"
				class="h-9 w-9 shrink-0 inline-flex items-center justify-center rounded-md text-ink-soft hover:text-ink hover:bg-surface2 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
				aria-label="Close preview"
				on:click={() => dispatch('close')}
			>
				<X class="w-5 h-5" aria-hidden="true" />
			</button>
		</div>

		<!-- Body -->
		<div class="flex-1 min-h-0 overflow-auto bg-page/50">
			{#if loading}
				<div class="h-64 flex items-center justify-center text-sm text-ink-soft" role="status">Loading…</div>
			{:else if failed}
				<div class="h-64 flex flex-col items-center justify-center gap-2 text-sm text-ink-soft p-4 text-center">
					<FileText class="w-8 h-8" aria-hidden="true" />
					<p>This file could not be read for preview.</p>
				</div>
			{:else if attachment && objectUrl && kind === 'image'}
				<img src={objectUrl} alt={attachment.filename ?? 'Attachment'} class="w-full h-full object-contain" />
			{:else if attachment && objectUrl && kind === 'pdf'}
				<iframe src={objectUrl} title={attachment.filename ?? 'PDF preview'} class="w-full h-[60vh] border-0" />
			{:else if attachment && kind === 'text' && textContent !== null}
				<div class="p-4">
					<pre class="text-xs text-ink whitespace-pre-wrap font-mono">{textContent}</pre>
					{#if textTruncated}
						<p class="text-[11px] text-ink-soft mt-2">Showing the first 512 KB — download to read the full file.</p>
					{/if}
				</div>
			{:else if attachment && objectUrl && kind === 'audio'}
				<div class="p-4 flex items-center justify-center">
					<audio controls src={objectUrl} class="w-full" aria-label={attachment.filename ?? 'Audio preview'} />
				</div>
			{:else if attachment && objectUrl && kind === 'video'}
				<div class="p-4 flex items-center justify-center">
					<!-- svelte-ignore a11y-media-has-caption -->
					<video controls src={objectUrl} class="w-full max-h-[60vh]" aria-label={attachment.filename ?? 'Video preview'} />
				</div>
			{:else if attachment}
				<!-- A file there is no inline preview for (a binary) — a summary
				     card with the OCR excerpt when one is available, and the
				     download as the way to open it. -->
				<div class="h-64 flex flex-col items-center justify-center gap-3 text-center p-4">
					<div class="w-12 h-12 rounded-md bg-surface2 border border-line-soft flex items-center justify-center text-ink-soft">
						<FileText class="w-6 h-6" aria-hidden="true" />
					</div>
					<div>
						<p class="font-semibold text-ink">{attachment.filename ?? 'File'}</p>
						<p class="text-xs text-ink-soft">{formatFileSize(attachment.size)}{attachment.size ? ' · ' : ''}{kindLabel}</p>
					</div>
					<p class="text-xs text-ink-soft max-w-sm">This file format can't be previewed in the browser — download it to open on your device.</p>
					{#if attachment.ocrText}
						<pre class="text-xs text-ink-soft whitespace-pre-wrap bg-surface2 border border-line-soft rounded-md p-2 max-h-24 overflow-y-auto max-w-full text-left w-full">{attachment.ocrText}</pre>
					{/if}
				</div>
			{/if}
		</div>

		<!-- Footer -->
		<div class="flex items-center justify-between gap-3 px-4 py-3 border-t border-line-soft">
			<div class="flex items-center gap-2">
				{#if attachments.length > 1}
					<div class="inline-flex items-center rounded-md border border-line-soft bg-surface2">
						<button
							type="button"
							class="h-9 w-9 inline-flex items-center justify-center rounded-md text-ink-soft hover:text-ink disabled:opacity-50"
							aria-label="Previous file"
							disabled={current <= 0}
							on:click={prev}
						>
							<ChevronLeft class="w-5 h-5" aria-hidden="true" />
						</button>
						<span class="text-xs text-ink-soft px-1 tabular-nums">{current + 1} / {attachments.length}</span>
						<button
							type="button"
							class="h-9 w-9 inline-flex items-center justify-center rounded-md text-ink-soft hover:text-ink disabled:opacity-50"
							aria-label="Next file"
							disabled={current >= attachments.length - 1}
							on:click={next}
						>
							<ChevronRight class="w-5 h-5" aria-hidden="true" />
						</button>
					</div>
				{/if}
				{#if allowRemove}
					<button
						type="button"
						class="h-9 px-3 inline-flex items-center gap-1.5 rounded-md text-danger-text hover:bg-surface2"
						data-testid="attachment-viewer-remove"
						on:click={requestRemove}
					>
						<Trash2 class="w-4 h-4" aria-hidden="true" /> Remove
					</button>
				{/if}
			</div>
			<div class="flex items-center gap-2">
				<button
					type="button"
					class="h-11 px-4 inline-flex items-center gap-1.5 rounded-md border border-line text-ink hover:text-accent hover:border-accent disabled:opacity-50"
					disabled={!objectUrl}
					on:click={openInNewTab}
				>
					<ExternalLink class="w-4 h-4" aria-hidden="true" /> Open in new tab
				</button>
				<button
					type="button"
					class="h-11 px-4 inline-flex items-center gap-1.5 rounded-md bg-primary text-on-primary font-semibold disabled:opacity-50"
					disabled={!objectUrl}
					data-testid="attachment-viewer-download"
					on:click={download}
				>
					<Download class="w-4 h-4" aria-hidden="true" /> Download
				</button>
			</div>
		</div>
	</div>
</div>
