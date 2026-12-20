import { describe, it, expect } from 'vitest';
import {
	attachmentPreviewKind,
	clampIndex,
	formatFileSize,
	indexOfAttachment,
	TEXT_PREVIEW_LIMIT_BYTES,
	typedBlob,
} from './viewer';
import type { AttachmentMeta } from '$lib/api/types';

function attachment(overrides: Partial<AttachmentMeta> = {}): AttachmentMeta {
	return {
		id: 1,
		refType: 'asset',
		refId: 1,
		filename: 'file',
		contentType: 'application/octet-stream',
		size: 0,
		url: '',
		...overrides,
	};
}

// ---------------------------------------------------------------------------
// attachmentPreviewKind
// ---------------------------------------------------------------------------

describe('attachmentPreviewKind', () => {
	it('classifies images by the image/ prefix', () => {
		expect(attachmentPreviewKind(attachment({ contentType: 'image/png' }))).toBe('image');
		expect(attachmentPreviewKind(attachment({ contentType: 'image/jpeg' }))).toBe('image');
		expect(attachmentPreviewKind(attachment({ contentType: 'image/svg+xml' }))).toBe('image');
	});

	it('recognises a PDF regardless of the vendor suffix', () => {
		expect(attachmentPreviewKind(attachment({ contentType: 'application/pdf' }))).toBe('pdf');
	});

	it('treats text/*, JSON and +json as readable text', () => {
		expect(attachmentPreviewKind(attachment({ contentType: 'text/plain' }))).toBe('text');
		expect(attachmentPreviewKind(attachment({ contentType: 'text/csv' }))).toBe('text');
		expect(attachmentPreviewKind(attachment({ contentType: 'application/json' }))).toBe('text');
		expect(attachmentPreviewKind(attachment({ contentType: 'application/ld+json' }))).toBe('text');
	});

	it('classifies audio and video', () => {
		expect(attachmentPreviewKind(attachment({ contentType: 'audio/mpeg' }))).toBe('audio');
		expect(attachmentPreviewKind(attachment({ contentType: 'video/mp4' }))).toBe('video');
	});

	it('falls through to other for binaries and empty types', () => {
		expect(attachmentPreviewKind(attachment({ contentType: 'application/zip' }))).toBe('other');
		expect(attachmentPreviewKind(attachment({ contentType: 'application/vnd.ms-excel' }))).toBe('other');
		expect(attachmentPreviewKind(attachment({ contentType: '' }))).toBe('other');
	});

	it('is case-insensitive', () => {
		expect(attachmentPreviewKind(attachment({ contentType: 'IMAGE/PNG' }))).toBe('image');
		expect(attachmentPreviewKind(attachment({ contentType: 'Application/PDF' }))).toBe('pdf');
	});

	it('falls back to the filename extension when the type is empty', () => {
		expect(attachmentPreviewKind(attachment({ contentType: '', filename: 'manual.pdf' }))).toBe('pdf');
		expect(attachmentPreviewKind(attachment({ contentType: '', filename: 'notes.txt' }))).toBe('text');
		expect(attachmentPreviewKind(attachment({ contentType: '', filename: 'data.csv' }))).toBe('text');
		expect(attachmentPreviewKind(attachment({ contentType: '', filename: 'README.md' }))).toBe('text');
		expect(attachmentPreviewKind(attachment({ contentType: '', filename: 'config.json' }))).toBe('text');
		expect(attachmentPreviewKind(attachment({ contentType: '', filename: 'server.log' }))).toBe('text');
	});

	it('falls back to the filename extension for a generic octet-stream type', () => {
		expect(attachmentPreviewKind(attachment({ contentType: 'application/octet-stream', filename: 'photo.png' }))).toBe('image');
		expect(attachmentPreviewKind(attachment({ contentType: 'application/octet-stream', filename: 'clip.mp4' }))).toBe('video');
		expect(attachmentPreviewKind(attachment({ contentType: 'application/octet-stream', filename: 'song.mp3' }))).toBe('audio');
		expect(attachmentPreviewKind(attachment({ contentType: 'binary/octet-stream', filename: 'report.pdf' }))).toBe('pdf');
	});

	it('is case-insensitive on the filename extension', () => {
		expect(attachmentPreviewKind(attachment({ contentType: '', filename: 'MANUAL.PDF' }))).toBe('pdf');
		expect(attachmentPreviewKind(attachment({ contentType: '', filename: 'NOTES.TXT' }))).toBe('text');
	});

	it('still says other for an unknown extension or no filename', () => {
		expect(attachmentPreviewKind(attachment({ contentType: '', filename: 'archive.zip' }))).toBe('other');
		expect(attachmentPreviewKind(attachment({ contentType: '', filename: '' }))).toBe('other');
		expect(attachmentPreviewKind(attachment({ contentType: '', filename: null }))).toBe('other');
	});

	it('prefers a specific declared type over the extension', () => {
		expect(attachmentPreviewKind(attachment({ contentType: 'application/pdf', filename: 'x.txt' }))).toBe('pdf');
	});
});

// ---------------------------------------------------------------------------
// formatFileSize
// ---------------------------------------------------------------------------

describe('formatFileSize', () => {
	it('says nothing for a missing or zero size', () => {
		expect(formatFileSize(undefined)).toBe('');
		expect(formatFileSize(null)).toBe('');
		expect(formatFileSize(0)).toBe('');
		expect(formatFileSize(-1)).toBe('');
	});

	it('keeps bytes whole under a kilobyte', () => {
		expect(formatFileSize(1)).toBe('1 B');
		expect(formatFileSize(1023)).toBe('1023 B');
	});

	it('rounds to whole kilobytes', () => {
		expect(formatFileSize(1024)).toBe('1 KB');
		expect(formatFileSize(1536)).toBe('2 KB');
	});

	it('switches to megabytes with one decimal', () => {
		expect(formatFileSize(1024 * 1024)).toBe('1.0 MB');
		expect(formatFileSize(5.5 * 1024 * 1024)).toBe('5.5 MB');
	});
});

// ---------------------------------------------------------------------------
// typedBlob
// ---------------------------------------------------------------------------

describe('typedBlob', () => {
	it('returns the blob unchanged when the types already match', () => {
		const blob = new Blob(['x'], { type: 'image/png' });
		expect(typedBlob(blob, 'image/png')).toBe(blob);
	});

	it('returns the blob unchanged when no type is declared', () => {
		const blob = new Blob(['x']);
		expect(typedBlob(blob, null)).toBe(blob);
		expect(typedBlob(blob, undefined)).toBe(blob);
	});

	it('re-types a blob whose type does not match', () => {
		const blob = new Blob(['hello'], { type: 'application/octet-stream' });
		const retyped = typedBlob(blob, 'text/plain');
		expect(retyped.type).toBe('text/plain');
		expect(retyped.size).toBe(blob.size);
		expect(retyped).not.toBe(blob);
	});

	it('is case-insensitive on the already-correct type', () => {
		const blob = new Blob(['x'], { type: 'image/png' });
		expect(typedBlob(blob, 'IMAGE/png')).toBe(blob);
	});
});

// ---------------------------------------------------------------------------
// clampIndex / indexOfAttachment
// ---------------------------------------------------------------------------

describe('clampIndex', () => {
	it('clamps negative and over-long indices to the valid range', () => {
		expect(clampIndex(-1, 3)).toBe(0);
		expect(clampIndex(0, 3)).toBe(0);
		expect(clampIndex(2, 3)).toBe(2);
		expect(clampIndex(3, 3)).toBe(2);
		expect(clampIndex(99, 3)).toBe(2);
	});

	it('returns 0 for an empty list', () => {
		expect(clampIndex(5, 0)).toBe(0);
	});
});

describe('indexOfAttachment', () => {
	const list = [attachment({ id: 10 }), attachment({ id: 20 }), attachment({ id: 30 })];

	it('finds the index by id', () => {
		expect(indexOfAttachment(list, 20)).toBe(1);
	});

	it('falls back to 0 when the id is absent', () => {
		expect(indexOfAttachment(list, 999)).toBe(0);
	});

	it('falls back to 0 for an empty list', () => {
		expect(indexOfAttachment([], 20)).toBe(0);
	});
});

// ---------------------------------------------------------------------------
// The shared limit constant
// ---------------------------------------------------------------------------

describe('TEXT_PREVIEW_LIMIT_BYTES', () => {
	it('is 512 KB, the cap a text preview reads', () => {
		expect(TEXT_PREVIEW_LIMIT_BYTES).toBe(512 * 1024);
	});
});
