// src/lib/attachments/browser.test.ts — the pure decisions behind the
// per-member attachment browser (issue #141): file-type classification, the
// searchable haystack, the source/type/query filter, and the OCR excerpt.
import { describe, it, expect } from 'vitest';
import type { AttachmentMeta } from '$lib/api/types';
import {
	attachmentFileType,
	attachmentHaystack,
	matchesFilter,
	matchedOcrExcerpt,
} from './browser';

function file(overrides: Partial<AttachmentMeta> = {}): AttachmentMeta {
	return {
		id: 1,
		refType: 'vaccination',
		refId: 100,
		filename: 'card.pdf',
		contentType: 'application/pdf',
		size: 1024,
		url: '/api/v1/attachments/1/file',
		...overrides,
	};
}

describe('attachmentFileType', () => {
	it('recognises images, pdfs, documents and the rest', () => {
		expect(attachmentFileType(file({ contentType: 'image/png' }))).toBe('image');
		expect(attachmentFileType(file({ contentType: 'application/pdf' }))).toBe('pdf');
		expect(attachmentFileType(file({ contentType: 'text/plain' }))).toBe('document');
		expect(attachmentFileType(file({ contentType: 'application/octet-stream', filename: 'note.docx' }))).toBe('document');
		expect(attachmentFileType(file({ contentType: 'application/octet-stream', filename: 'archive.zip' }))).toBe('other');
	});
});

describe('attachmentHaystack', () => {
	it('joins the filename, OCR text and the parent record', () => {
		const f = file({
			filename: 'booster.pdf',
			ocrText: 'Hepatitis B booster',
			record: { kind: 'vaccine', category: 'vaccines', label: 'DTaP', summary: 'Hepatitis B', occurredAt: '2026-01-01' },
		});
		expect(attachmentHaystack(f)).toContain('booster.pdf');
		expect(attachmentHaystack(f)).toContain('hepatitis b booster');
		expect(attachmentHaystack(f)).toContain('dtap');
	});
});

describe('matchesFilter', () => {
	const list = [
		file({ id: 1, refType: 'vaccination', filename: 'card.pdf', ocrText: 'Rabies certificate' }),
		file({ id: 2, refType: 'journal', filename: 'clinic.pdf', contentType: 'application/pdf', record: { kind: 'journal', category: 'journal', label: 'Clinic day', summary: 'Weigh-in', occurredAt: null } }),
		file({ id: 3, refType: 'subject', filename: 'health-card.pdf', contentType: 'application/pdf' }),
	];

	it('matches nothing when every filter is blank', () => {
		expect(list.filter((a) => matchesFilter(a, { query: '', source: '', fileType: '' }))).toHaveLength(3);
	});

	it('filters by source', () => {
		expect(list.filter((a) => matchesFilter(a, { query: '', source: 'journal', fileType: '' }))).toHaveLength(1);
	});

	it('filters by file type', () => {
		expect(list.filter((a) => matchesFilter(a, { query: '', source: '', fileType: 'pdf' }))).toHaveLength(3);
	});

	it('searches across filename and OCR text and record name', () => {
		expect(list.filter((a) => matchesFilter(a, { query: 'rabies', source: '', fileType: '' }))).toHaveLength(1);
		expect(list.filter((a) => matchesFilter(a, { query: 'clinic day', source: '', fileType: '' }))).toHaveLength(1);
		expect(list.filter((a) => matchesFilter(a, { query: 'health', source: '', fileType: '' }))).toHaveLength(1);
	});

	it('combines source and query', () => {
		const result = list.filter((a) => matchesFilter(a, { query: 'rabies', source: 'vaccination', fileType: '' }));
		expect(result).toHaveLength(1);
		expect(result[0].id).toBe(1);
	});
});

describe('matchedOcrExcerpt', () => {
	it('returns the short window around a match', () => {
		const f = file({ ocrText: 'The clinic recorded a booster today and filed the lot sticker with the record.' });
		const excerpt = matchedOcrExcerpt(f, 'booster');
		expect(excerpt).toContain('booster');
	});

	it('returns null when there is no match or no text', () => {
		expect(matchedOcrExcerpt(file({ ocrText: null }), 'x')).toBeNull();
		expect(matchedOcrExcerpt(file({ ocrText: 'nothing here' }), 'absent')).toBeNull();
		expect(matchedOcrExcerpt(file({ ocrText: 'here' }), '')).toBeNull();
	});
});