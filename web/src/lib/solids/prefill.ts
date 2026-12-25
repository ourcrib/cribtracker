// web/src/lib/solids/prefill.ts
//
// A lightweight hand-off so "Log this food" in the SolidsPanel Guide (or a
// suggestion that names a food) can open the log sheet with that food already
// on the plate. The logger reads and clears it on mount; nothing persists.
import { writable } from 'svelte/store';

export interface PrefillFood {
	code?: string;
	customFoodId?: number;
	name: string;
	foodGroup: string;
	allergens: string[];
	ironRich: boolean;
}

export const solidsPrefill = writable<PrefillFood | null>(null);

export function prefillSolid(food: PrefillFood): void {
	solidsPrefill.set(food);
}

export function consumeSolidPrefill(): PrefillFood | null {
	let value: PrefillFood | null = null;
	solidsPrefill.update((v) => {
		value = v;
		return null;
	});
	return value;
}