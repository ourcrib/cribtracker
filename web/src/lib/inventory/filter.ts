// src/lib/inventory/filter.ts — pure, client-side search + category filtering
// for the inventory panel (issue #128).
//
// Nothing here touches the API, the DOM, or a store: the panel already holds
// the active family's items in memory, so filtering is instant and composes
// beside `InventoryStats`'s own `activeFilter` (alerts, expiring, drift, …).

import type { InventoryItem } from '$lib/api/types';

export interface InventoryFilterOptions {
	/** Multi-token, case-insensitive search. Empty = no search narrowing. */
	query?: string;
	/** A category id to narrow to; empty = all categories. */
	category?: string;
	/** Resolve a category id to its friendly label, for label matching. */
	categoryLabel?: (categoryId: string) => string;
}

/** Lowercased whitespace tokens, or an empty array when nothing to match. */
function tokensOf(query?: string): string[] {
	return (query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
}

/**
 * Narrow items to those matching every search token (across name, variant,
 * category, the category's friendly label, and notes) and — when set — the
 * chosen category. Search and category compose: both must hold.
 */
export function filterInventory(items: InventoryItem[], options: InventoryFilterOptions = {}): InventoryItem[] {
	const tokens = tokensOf(options.query);
	const category = options.category ?? '';
	return items.filter((item) => {
		if (category && item.category !== category) return false;
		if (!tokens.length) return true;
		const label = options.categoryLabel ? options.categoryLabel(item.category) : item.category;
		const hay = [item.name, item.variant ?? '', item.category, label, item.notes ?? '']
			.join(' ')
			.toLowerCase();
		return tokens.every((token) => hay.includes(token));
	});
}