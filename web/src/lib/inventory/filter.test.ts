// src/lib/inventory/filter.test.ts — the pure search + category filter (#128).
import { describe, it, expect } from 'vitest';
import { filterInventory } from './filter';
import type { InventoryItem } from '$lib/api/types';

function item(id: number, overrides: Partial<InventoryItem> = {}): InventoryItem {
	return {
		id,
		memberId: null,
		name: `Item ${id}`,
		category: 'household',
		variant: null,
		quantity: 1,
		unit: 'count',
		packSize: null,
		leadDays: null,
		eventCategory: null,
		eventOption: null,
		unitsPerDecrement: null,
		consumeCarry: 0,
		decrementPerEvent: null,
		consumptionRule: null,
		active: true,
		notes: null,
		consumptionPerDay: 0,
		daysOfCover: null,
		runoutAt: null,
		lowConfidence: false,
		alerting: false,
		ledgerQuantity: null,
		drift: null,
		consumeIntervalDays: null,
		consumeStartedAt: null,
		expiresAt: null,
		daysToExpiry: null,
		nextConsumptionAt: null,
		...overrides,
	};
}

const items: InventoryItem[] = [
	item(1, { name: 'Diapers', category: 'diapers', variant: 'Size 4', notes: 'box of 90' }),
	item(2, { name: 'Furnace filter', category: 'filters', variant: '16x25x1', notes: 'MERV 11' }),
	item(3, { name: 'AA batteries', category: 'batteries', variant: null }),
];

const labels = (id: string) => ({ diapers: 'Diapers', filters: 'Filters', batteries: 'Batteries' }[id] ?? id);

describe('filterInventory', () => {
	it('returns every item when nothing is set', () => {
		expect(filterInventory(items)).toHaveLength(3);
	});

	it('matches multiple tokens with AND semantics across name, variant and notes', () => {
		expect(filterInventory(items, { query: 'size 4 diapers' }).map((i) => i.id)).toEqual([1]);
		expect(filterInventory(items, { query: 'filter 16x25' }).map((i) => i.id)).toEqual([2]);
		expect(filterInventory(items, { query: 'MERV 11' }).map((i) => i.id)).toEqual([2]);
	});

	it('matches the friendly category label', () => {
		expect(filterInventory(items, { query: 'Batteries', categoryLabel: labels }).map((i) => i.id)).toEqual([3]);
	});

	it('is case-insensitive', () => {
		expect(filterInventory(items, { query: 'FURNACE FILTER' }).map((i) => i.id)).toEqual([2]);
	});

	it('narrows by category id', () => {
		expect(filterInventory(items, { category: 'filters' }).map((i) => i.id)).toEqual([2]);
	});

	it('composes category and query', () => {
		expect(filterInventory(items, { category: 'diapers', query: 'size 4' }).map((i) => i.id)).toEqual([1]);
		expect(filterInventory(items, { category: 'filters', query: 'diapers' })).toEqual([]);
	});

	it('returns nothing when no item matches', () => {
		expect(filterInventory(items, { query: 'zzz-nope' })).toEqual([]);
	});
});