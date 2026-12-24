// src/lib/inventory/checkin.ts — pure helpers for the daily stock check-in (#137):
// snooze persistence, deduction preview math, submit payload building, and the
// auto-open gate. Kept free of Svelte so the rules are unit-testable.
import type {
	CheckinEntry,
	CheckinItemEntry,
	CheckinPrompt,
	CheckinResponse,
	CheckinStandaloneItem,
} from '$lib/api/types';
import type { KeyValueStore } from '$lib/logging/timers';

export function snoozeStorageKey(familyId: string): string {
	return `cribtracker.checkinSnoozed.${familyId}`;
}

/** True when the caregiver dismissed the sheet for this exact forDate. */
export function isSnoozed(store: KeyValueStore, familyId: string, forDate: string): boolean {
	try {
		return store.getItem(snoozeStorageKey(familyId)) === forDate;
	} catch {
		return false;
	}
}

/** Remember the dismissal for this forDate (a new day auto-opens again). */
export function snooze(store: KeyValueStore, familyId: string, forDate: string): void {
	try {
		store.setItem(snoozeStorageKey(familyId), forDate);
	} catch {
		/* storage unavailable */
	}
}

export function hasRunningTimer(timers: { running: boolean }[]): boolean {
	return timers.some((t) => t.running);
}

export interface CheckinAutoOpenState {
	enabled: boolean;
	due: boolean;
	completedToday: boolean;
	snoozed: boolean;
	sheetOpen: boolean;
	timers: { running: boolean }[];
	/** Optional guard so an empty check-in never opens a blank sheet. */
	hasContent?: boolean;
}

export function shouldAutoOpen(state: CheckinAutoOpenState): boolean {
	if (state.hasContent === false) return false;
	return (
		state.enabled &&
		state.due &&
		!state.completedToday &&
		!state.snoozed &&
		!state.sheetOpen &&
		!hasRunningTimer(state.timers)
	);
}

/** One prompt's live draft in the sheet. */
export interface PromptSelection {
	missedCount: number;
	billedItemId?: number | null;
}

/** One line of the live deduction preview. */
export interface Deduction {
	itemId: number;
	itemName: string;
	fromQty: number;
	toQty: number;
}

/**
 * A stable key for one prompt: the same member/category/condition combination
 * is one prompt, including the household prompt (subjectId null).
 */
export function promptKey(prompt: CheckinPrompt): string {
	const attrs = prompt.attrs ?? {};
	const attrKey = Object.keys(attrs)
		.sort()
		.map((key) => `${key}=${attrs[key] ?? ''}`)
		.join(',');
	return `${prompt.subjectId ?? 'household'}|${prompt.category}|${attrKey}`;
}

/** The billed item a prompt will bill by default (the chosen pack or API default). */
export function billedItemFor(prompt: CheckinPrompt, selection?: PromptSelection): number | null {
	if (prompt.category !== 'diapers') return null;
	return selection?.billedItemId ?? prompt.defaultItemId ?? prompt.packs[0]?.id ?? null;
}

/**
 * Pure preview math for the live preview.
 *
 * Whole-use math mirrors the server: `carry = consumeCarry + missedCount`,
 * `whole = floor(carry / unitsPerUse)`, `deducted = whole * amountPerUse`.
 * For a diapers prompt only the chosen pack's diaper rule deducts (other
 * diaper sizes stay on the shelf); non-diaper rules (wipes, pail refills)
 * still deduct. Standalone `itemSelections` fold into the same totals.
 */
export function previewDeductions(
	prompts: CheckinPrompt[],
	standaloneItems: CheckinStandaloneItem[],
	promptSelections: Record<string, PromptSelection>,
	itemSelections: Record<number, number>,
): Deduction[] {
	const totals = new Map<number, { itemId: number; itemName: string; fromQty: number; deducted: number }>();

	function add(itemId: number, itemName: string, fromQty: number, deducted: number) {
		if (!Number.isFinite(deducted) || deducted <= 0) return;
		const cur = totals.get(itemId);
		if (cur) cur.deducted += deducted;
		else totals.set(itemId, { itemId, itemName, fromQty, deducted });
	}

	for (const prompt of prompts) {
		const selection = promptSelections[promptKey(prompt)];
		const missedCount = Math.max(0, Math.floor(Number(selection?.missedCount) || 0));
		if (missedCount <= 0) continue;
		const billedItemId = billedItemFor(prompt, selection);
		for (const rule of prompt.affectedRules ?? []) {
			if (prompt.category === 'diapers' && rule.category === 'diapers' && rule.itemId !== billedItemId) continue;
			const unitsPerUse = Math.max(1, Number(rule.unitsPerUse) || 1);
			const amountPerUse = Number(rule.amountPerUse) || 1;
			const carry = (Number(rule.consumeCarry) || 0) + missedCount;
			const whole = Math.floor(carry / unitsPerUse);
			const deducted = whole * amountPerUse;
			add(rule.itemId, rule.itemName, Number(rule.quantity) || 0, deducted);
		}
	}

	for (const item of standaloneItems) {
		const used = Number(itemSelections[item.itemId]) || 0;
		if (used <= 0) continue;
		add(item.itemId, item.name, Number(item.quantity) || 0, used);
	}

	return [...totals.values()].map(({ itemId, itemName, fromQty, deducted }) => ({
		itemId,
		itemName,
		fromQty,
		toQty: Math.max(0, fromQty - deducted),
	}));
}

/** Build the POST /inventory/checkin body from the sheet's draft. */
export function buildCheckinPayload(
	checkin: CheckinResponse,
	promptSelections: Record<string, PromptSelection>,
	itemSelections: Record<number, number>,
): { forDate: string; entries: CheckinEntry[]; itemEntries: CheckinItemEntry[] } {
	const entries: CheckinEntry[] = [];
	for (const prompt of checkin.prompts) {
		const selection = promptSelections[promptKey(prompt)];
		const missedCount = Math.max(0, Math.floor(Number(selection?.missedCount) || 0));
		if (missedCount <= 0) continue;
		const entry: CheckinEntry = {
			subjectId: prompt.subjectId,
			category: prompt.category,
			attrs: prompt.attrs && Object.keys(prompt.attrs).length ? prompt.attrs : null,
			missedCount,
		};
		if (prompt.category === 'diapers') entry.billedItemId = billedItemFor(prompt, selection);
		entries.push(entry);
	}

	const itemEntries: CheckinItemEntry[] = [];
	for (const item of checkin.standaloneItems) {
		const usedQuantity = Number(itemSelections[item.itemId]) || 0;
		if (usedQuantity <= 0) continue;
		itemEntries.push({ itemId: item.itemId, usedQuantity });
	}

	return { forDate: checkin.forDate, entries, itemEntries };
}
