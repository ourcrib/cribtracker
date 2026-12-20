// A small, dependency-free reader for GitHub's generated release bodies.
// Only the predictable Markdown subset used by `gh release create
// --generate-notes` is parsed. The component renders real elements, so API
// content is never interpolated as raw HTML.

export interface Segment {
	text: string;
	href?: string;
}

export type NoteBlock =
	| { kind: 'heading'; segments: Segment[] }
	| { kind: 'list'; items: Segment[][] }
	| { kind: 'paragraph'; segments: Segment[] };

// One pass over the text: a `[label](url)` link, a bare URL, or an `@handle`.
// GitHub Apps appear as `@app-name[bot]` and link to their app page.
const INLINE = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s)]+)|@([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))(\[bot\])?/g;

/** A short, readable label for a bare GitHub URL. */
export function shortUrlLabel(url: string): string {
	try {
		const parsed = new URL(url);
		if (parsed.hostname === 'www.github.com' || parsed.hostname === 'github.com') {
			const parts = parsed.pathname.split('/').filter(Boolean); // owner/repo/kind/...
			const kind = parts[2];
			const rest = parts.slice(3).join('/');
			if ((kind === 'pull' || kind === 'issues') && /^\d+$/.test(rest)) return `#${rest}`;
			if (kind === 'compare') return decodeURIComponent(rest);
			if (kind === 'releases' && parts[3] === 'tag') return parts.slice(4).join('/');
		}
		return url.replace(/^https?:\/\//, '');
	} catch {
		return url;
	}
}

/** Split one line into text and link segments. Bold markers are dropped. */
export function parseInline(input: string): Segment[] {
	const text = input.replace(/\*\*/g, '').replace(/__/g, '');
	const out: Segment[] = [];
	let last = 0;
	INLINE.lastIndex = 0;
	let match: RegExpExecArray | null;
	while ((match = INLINE.exec(text)) !== null) {
		const at = match.index;
		// A word `x@y.z` is not a mention; require a start-of-line or whitespace.
		if (match[4] !== undefined && at > 0 && !/[\s(]/.test(text[at - 1]!)) continue;
		if (at > last) out.push({ text: text.slice(last, at) });
		if (match[1] !== undefined && match[2] !== undefined) {
			out.push({ text: match[1], href: match[2] });
		} else if (match[3] !== undefined) {
			out.push({ text: shortUrlLabel(match[3]), href: match[3] });
		} else if (match[4] !== undefined) {
			const isBot = match[5] !== undefined;
			out.push({
				text: `@${match[4]}${isBot ? '[bot]' : ''}`,
				href: `https://github.com/${isBot ? 'apps/' : ''}${match[4]}`,
			});
		}
		last = INLINE.lastIndex;
	}
	if (last < text.length) out.push({ text: text.slice(last) });
	return out.filter((segment) => segment.text.length > 0);
}

/** Group a release body into headings, bullet lists, and paragraphs. */
export function parseReleaseNotes(body: string): NoteBlock[] {
	const blocks: NoteBlock[] = [];
	let list: Segment[][] | null = null;
	const flush = () => {
		if (list && list.length > 0) blocks.push({ kind: 'list', items: list });
		list = null;
	};

	for (const rawLine of body.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (line.length === 0) {
			flush();
			continue;
		}
		if (/^#{2,3}\s+/.test(line)) {
			flush();
			blocks.push({ kind: 'heading', segments: parseInline(line.replace(/^#{2,3}\s+/, '')) });
			continue;
		}
		if (/^[*-]\s+/.test(line)) {
			(list ??= []).push(parseInline(line.replace(/^[*-]\s+/, '')));
			continue;
		}
		flush();
		blocks.push({ kind: 'paragraph', segments: parseInline(line) });
	}
	flush();
	return blocks;
}

/**
 * Trim parsed notes for the compact homepage card: keep headings and the first
 * `maxItems` bullet items, and drop trailing paragraph links (the card's own
 * link row covers "full changelog").
 */
export function compactNotes(
	blocks: NoteBlock[],
	maxItems = 4,
): { blocks: NoteBlock[]; truncated: boolean } {
	const out: NoteBlock[] = [];
	let items = 0;
	let truncated = false;
	for (const block of blocks) {
		// Do not leave a trailing heading (for example, "New Contributors")
		// above an empty list once the homepage's bullet budget is spent.
		if (items >= maxItems) {
			truncated = true;
			break;
		}
		if (block.kind === 'heading') {
			out.push(block);
			continue;
		}
		if (block.kind === 'list') {
			const room = maxItems - items;
			if (room <= 0) {
				truncated = true;
				break;
			}
			const kept = block.items.slice(0, room);
			if (kept.length < block.items.length) truncated = true;
			items += kept.length;
			if (kept.length > 0) out.push({ kind: 'list', items: kept });
			continue;
		}
		// Keep paragraphs except trailing changelog links.
		const carriesLink = block.segments.some((s) => s.href);
		if (!carriesLink) out.push(block);
		else truncated = true;
	}
	return { blocks: out, truncated };
}
