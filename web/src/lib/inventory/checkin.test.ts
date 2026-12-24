// src/lib/inventory/checkin.test.ts — pure preview / snooze / gating math (#137).
import { describe, it, expect } from 'vitest';
import type { CheckinPrompt, CheckinResponse, CheckinStandaloneItem } from '$lib/api/types';
import {
	buildCheckinPayload,
	hasRunningTimer,
	isSnoozed,
	previewDeductions,
	promptKey,
	shouldAutoOpen,
	snooze,
	snoozeStorageKey,
} from './checkin';

function memoryStore() {
	const values = new Map<string, string>();
	return {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => { values.set(key, value); },
		removeItem: (key: string) => { values.delete(key); },
	};
}

function prompt(overrides: Partial<CheckinPrompt> = {}): CheckinPrompt {
	return {
		subjectId: 2,
		subjectName: 'Maya',
		category: 'diapers',
		categoryLabel: 'Diapers',
		attrs: {},
		loggedCount: 4,
		sevenDayAvg: 7,
		packs: [
			{ id: 1, name: 'Pampers Size 2', variant: null, quantity: 41 },
			{ id: 2, name: 'Pampers Size 3', variant: null, quantity: 60 },
		],
		defaultItemId: 1,
		affectedRules: [
			{
				itemId: 1,
				itemName: 'Pampers Size 2',
				variant: null,
				category: 'diapers',
				quantity: 41,
				unit: 'count',
				unitsPerUse: 1,
				amountPerUse: 1,
				consumeCarry: 0,
			},
			{
				itemId: 2,
				itemName: 'Pampers Size 3',
				variant: null,
				category: 'diapers',
				quantity: 60,
				unit: 'count',
				unitsPerUse: 1,
				amountPerUse: 1,
				consumeCarry: 0,
			},
			{
				itemId: 3,
				itemName: 'WaterWipes',
				variant: null,
				category: 'baby_care',
				quantity: 112,
				unit: 'count',
				unitsPerUse: 1,
				amountPerUse: 3,
				consumeCarry: 0,
			},
		],
		...overrides,
	};
}

describe('previewDeductions', () => {
	it('matches the issue live-preview numbers: 3 changes => 3 diapers and 9 wipes', () => {
		const p = prompt();
		const deductions = previewDeductions(
			[p],
			[],
			{ [promptKey(p)]: { missedCount: 3, billedItemId: 1 } },
			{},
		);
		expect(deductions).toEqual([
			{ itemId: 1, itemName: 'Pampers Size 2', fromQty: 41, toQty: 38 },
			{ itemId: 3, itemName: 'WaterWipes', fromQty: 112, toQty: 103 },
		]);
	});

	it('leaves other diaper sizes untouched even when they carry a matching rule', () => {
		const p = prompt({
			affectedRules: [
				{
					itemId: 1, itemName: 'Pampers Size 2', variant: null, category: 'diapers',
					quantity: 41, unit: 'count', unitsPerUse: 1, amountPerUse: 1, consumeCarry: 0,
				},
				{
					itemId: 2, itemName: 'Pampers Size 3', variant: null, category: 'diapers',
					quantity: 60, unit: 'count', unitsPerUse: 1, amountPerUse: 1, consumeCarry: 0,
				},
				{
					itemId: 3, itemName: 'Wipes', variant: null, category: 'baby_care',
					quantity: 100, unit: 'count', unitsPerUse: 1, amountPerUse: 3, consumeCarry: 0,
				},
			],
		});
		const deductions = previewDeductions(
			[p],
			[],
			{ [promptKey(p)]: { missedCount: 2, billedItemId: 2 } },
			{},
		);
		expect(deductions.map((d) => [d.itemId, d.toQty])).toEqual([[2, 58], [3, 94]]);
	});

	it('advances the pail carry and only deducts on the 25th change (1 per 25)', () => {
		const p = prompt({
			packs: [],
			defaultItemId: null,
			affectedRules: [
				{
					itemId: 4, itemName: 'Diaper Pail Refill', variant: null, category: 'household',
					quantity: 3, unit: 'count', unitsPerUse: 25, amountPerUse: 1, consumeCarry: 24,
				},
			],
		});
		// 24 carried + 1 missed = 25 => one whole use, one refill deducted.
		expect(
			previewDeductions([p], [], { [promptKey(p)]: { missedCount: 1 } }, {})
		).toEqual([{ itemId: 4, itemName: 'Diaper Pail Refill', fromQty: 3, toQty: 2 }]);
		// 24 carried + 3 missed = 27 => still just one whole use (remainder carries).
		expect(
			previewDeductions([p], [], { [promptKey(p)]: { missedCount: 3 } }, {})
		).toEqual([{ itemId: 4, itemName: 'Diaper Pail Refill', fromQty: 3, toQty: 2 }]);
	});

	it('deducts nothing when the carry does not reach a whole use', () => {
		const p = prompt({
			affectedRules: [
				{
					itemId: 4, itemName: 'Diaper Pail Refill', variant: null, category: 'household',
					quantity: 3, unit: 'count', unitsPerUse: 25, amountPerUse: 1, consumeCarry: 20,
				},
			],
		});
		expect(previewDeductions([p], [], { [promptKey(p)]: { missedCount: 3 } }, {})).toEqual([]);
	});

	it('folds standalone item quantities into the preview and clamps at zero', () => {
		const standalone: CheckinStandaloneItem[] = [
			{ itemId: 9, name: 'Paper towels', variant: null, unit: 'roll', quantity: 2 },
			{ itemId: 10, name: 'Wipes refill', variant: null, unit: 'count', quantity: 5 },
		];
		const deductions = previewDeductions([], standalone, {}, { 9: 1, 10: 8 });
		expect(deductions).toEqual([
			{ itemId: 9, itemName: 'Paper towels', fromQty: 2, toQty: 1 },
			{ itemId: 10, itemName: 'Wipes refill', fromQty: 5, toQty: 0 },
		]);
	});
});

describe('snooze storage', () => {
	it('stores the forDate under the family-scoped key', () => {
		const store = memoryStore();
		expect(snoozeStorageKey('fam-1')).toBe('cribtracker.checkinSnoozed.fam-1');
		expect(isSnoozed(store, 'fam-1', '2026-12-23')).toBe(false);
		snooze(store, 'fam-1', '2026-12-23');
		expect(store.getItem('cribtracker.checkinSnoozed.fam-1')).toBe('2026-12-23');
		expect(isSnoozed(store, 'fam-1', '2026-12-23')).toBe(true);
		// A different day is not snoozed, and another family is unaffected.
		expect(isSnoozed(store, 'fam-1', '2026-12-24')).toBe(false);
		expect(isSnoozed(store, 'fam-2', '2026-12-23')).toBe(false);
	});
});

describe('shouldAutoOpen', () => {
	const base = {
		enabled: true,
		due: true,
		completedToday: false,
		snoozed: false,
		sheetOpen: false,
		timers: [] as { running: boolean }[],
	};

	it('opens only when enabled, due, incomplete, unsnoozed, clear and timer-free', () => {
		expect(shouldAutoOpen(base)).toBe(true);
		expect(shouldAutoOpen({ ...base, enabled: false })).toBe(false);
		expect(shouldAutoOpen({ ...base, due: false })).toBe(false);
		expect(shouldAutoOpen({ ...base, completedToday: true })).toBe(false);
		expect(shouldAutoOpen({ ...base, snoozed: true })).toBe(false);
		expect(shouldAutoOpen({ ...base, sheetOpen: true })).toBe(false);
		expect(shouldAutoOpen({ ...base, timers: [{ running: true }] })).toBe(false);
		expect(shouldAutoOpen({ ...base, timers: [{ running: false }] })).toBe(true);
		expect(shouldAutoOpen({ ...base, hasContent: false })).toBe(false);
	});

	it('hasRunningTimer only counts actively running timers', () => {
		expect(hasRunningTimer([])).toBe(false);
		expect(hasRunningTimer([{ running: false }, { running: false }])).toBe(false);
		expect(hasRunningTimer([{ running: false }, { running: true }])).toBe(true);
	});
});

describe('buildCheckinPayload', () => {
	it('omits zero prompts and builds diaper entries with the chosen pack', () => {
		const p = prompt();
		const standalone: CheckinStandaloneItem[] = [
			{ itemId: 9, name: 'Paper towels', variant: null, unit: 'roll', quantity: 2 },
		];
		const checkin: CheckinResponse = {
			enabled: true,
			due: true,
			completedToday: false,
			forDate: '2026-12-23',
			window: 'yesterday',
			checkInHour: 8,
			prompts: [p],
			standaloneItems: standalone,
		};
		const payload = buildCheckinPayload(
			checkin,
			{ [promptKey(p)]: { missedCount: 3, billedItemId: 2 } },
			{ 9: 1 },
		);
		expect(payload).toEqual({
			forDate: '2026-12-23',
			entries: [
				{ subjectId: 2, category: 'diapers', attrs: null, missedCount: 3, billedItemId: 2 },
			],
			itemEntries: [{ itemId: 9, usedQuantity: 1 }],
		});
	});

	it('builds an empty body for Nothing missed', () => {
		const p = prompt();
		const checkin: CheckinResponse = {
			enabled: true,
			due: true,
			completedToday: false,
			forDate: '2026-12-23',
			window: 'yesterday',
			checkInHour: 8,
			prompts: [p],
			standaloneItems: [],
		};
		expect(buildCheckinPayload(checkin, { [promptKey(p)]: { missedCount: 0 } }, {})).toEqual({
			forDate: '2026-12-23',
			entries: [],
			itemEntries: [],
		});
	});
});
