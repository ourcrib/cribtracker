// src/lib/attachments/viewer.ts — the pure helpers behind the in-app
// attachment viewer (issue #133). Shared by `AttachmentViewerModal.svelte`
// and its unit tests, so the "what kind of file is this, and how big is it"
// decisions live in one place rather than in the markup.
import type { AttachmentMeta } from '$lib/api/types';

/** How the viewer should render a file, decided from its declared MIME type. */
export type AttachmentPreviewKind =
	| 'image'
	| 'pdf'
	| 'text'
	| 'audio'
	| 'video'
	| 'other';

/** The largest text file the viewer will read into memory and display. */
export const TEXT_PREVIEW_LIMIT_BYTES = 512 * 1024;

/**
 * Classify one stored file for preview. The type comes from what the uploader
 * declared, so a tiny `image/` prefix match is the only practical test there;
 * everything exports a concrete type string so no content sniffing is needed.
 * When the declared type is missing or generic (`application/octet-stream`),
 * the lowercase filename extension is the fallback hint.
 */
export function attachmentPreviewKind(attachment: {
	contentType: string;
	filename?: string | null;
}): AttachmentPreviewKind {
	let type = (attachment.contentType || '').toLowerCase();
	if (!type || type === 'application/octet-stream' || type === 'binary/octet-stream') {
		const ext = (attachment.filename ?? '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';
		switch (ext) {
			case 'pdf':
				return 'pdf';
			case 'txt':
			case 'csv':
			case 'md':
			case 'json':
			case 'log':
				return 'text';
			case 'png':
			case 'jpg':
			case 'jpeg':
			case 'gif':
			case 'webp':
			case 'svg':
				return 'image';
			case 'mp3':
			case 'wav':
			case 'ogg':
				return 'audio';
			case 'mp4':
			case 'webm':
			case 'mov':
				return 'video';
			default:
				break;
		}
	}
	if (type.startsWith('image/')) return 'image';
	if (type === 'application/pdf') return 'pdf';
	if (type.startsWith('text/')) return 'text';
	if (type === 'application/json' || type.endsWith('+json')) return 'text';
	if (type.startsWith('audio/')) return 'audio';
	if (type.startsWith('video/')) return 'video';
	return 'other';
}

/** A human-readable size, compactly: `512 KB`, `1.5 MB`, `3 B`. */
export function formatFileSize(bytes: number | null | undefined): string {
	if (!bytes || bytes <= 0) return '';
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Re-type a fetched blob to the file's declared MIME type. The browser infers
 * an object URL's content type from the blob's own `type`, and the API
 * sometimes hands back a generic `application/octet-stream` for a file that is
 * really a PDF or an image — which makes an `<iframe>`/`<video>` preview load
 * nothing and a plain-text read come out as garbage. `Blob.slice` copies the
 * bytes with the type we were told, leaving the original untouched.
 */
export function typedBlob(data: Blob, contentType?: string | null): Blob {
	if (!contentType) return data;
	if (data.type && data.type.toLowerCase() === contentType.toLowerCase()) return data;
	try {
		return data.slice(0, data.size, contentType);
	} catch {
		return data;
	}
}

/**
 * Kick off a browser download for an object URL. The `download` attribute
 * names the saved file; the caller owns revoking the URL once the save is
 * underway (or on teardown), since the click is effectively fire-and-forget.
 */
export function triggerBlobDownload(url: string, filename?: string | null): void {
	const link = document.createElement('a');
	link.href = url;
	link.download = filename || 'file';
	document.body.appendChild(link);
	link.click();
	link.remove();
}

/** The file to show when indexing into a list may be off the ends. */
export function clampIndex(index: number, length: number): number {
	if (length <= 0) return 0;
	if (index < 0) return 0;
	if (index >= length) return length - 1;
	return index;
}

/** The index of `attachments` holding `id`, or 0 when it is not present. */
export function indexOfAttachment(attachments: AttachmentMeta[], id: number): number {
	const found = attachments.findIndex((a) => a.id === id);
	return found >= 0 ? found : 0;
}
