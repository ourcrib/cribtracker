// src/lib/attachments/browser.ts — the pure decisions behind the per-member
// attachment browser (issue #141). Kept out of the component so the filter,
// search and type classification are unit-testable rather than buried in markup.
import type { AttachmentMeta } from '$lib/api/types';

/** The coarse file-type bucket a filter selects on. */
export type AttachmentFileType = 'image' | 'pdf' | 'document' | 'other';

/** Classify a file from its declared MIME type, with a filename-extension fallback. */
export function attachmentFileType(a: AttachmentMeta): AttachmentFileType {
	const t = (a.contentType || '').toLowerCase();
	if (t.startsWith('image/')) return 'image';
	if (t === 'application/pdf') return 'pdf';
	if (
		t.startsWith('text/')
		|| t === 'application/json'
		|| t.endsWith('+json')
		|| /\.(doc|docx|txt|csv|md)$/i.test(a.filename ?? '')
	) return 'document';
	return 'other';
}

/** The searchable text of one file: name, OCR text and the parent record. */
export function attachmentHaystack(a: AttachmentMeta): string {
	return [
		a.filename ?? '',
		a.ocrText ?? '',
		a.record?.label ?? '',
		a.record?.summary ?? '',
	].join('\n').toLowerCase();
}

/** The filter that the browser's list applies. */
export interface AttachmentFilter {
	query: string;
	source: string;
	fileType: string;
}

/**
 * Does a file pass the search + source + type filter? A blank query matches;
 * the query is a substring match over the haystack (case-insensitive).
 */
export function matchesFilter(a: AttachmentMeta, filter: AttachmentFilter): boolean {
	if (filter.source && a.refType !== filter.source) return false;
	if (filter.fileType && attachmentFileType(a) !== filter.fileType) return false;
	const q = filter.query.trim().toLowerCase();
	if (q && !attachmentHaystack(a).includes(q)) return false;
	return true;
}

/**
 * The short excerpt of a file's OCR text that contains the query, for the
 * "why did this match" line under a search result.
 */
export function matchedOcrExcerpt(a: AttachmentMeta, rawQuery: string): string | null {
	const q = rawQuery.trim().toLowerCase();
	if (!q || !a.ocrText) return null;
	const idx = a.ocrText.toLowerCase().indexOf(q);
	if (idx < 0) return null;
	const start = Math.max(0, idx - 30);
	const end = Math.min(a.ocrText.length, idx + q.length + 40);
	const excerpt = a.ocrText.slice(start, end).replace(/\s+/g, ' ').trim();
	return (start > 0 ? '…' : '') + excerpt + (end < a.ocrText.length ? '…' : '');
}