// web/src/lib/solids/allergens.ts
//
// The 9 major allergens, client-side, plus the pure spacing-heads-up logic.
// The server is the source of truth (it derives every status from logged
// meals), but the pickers and the spacing heads-up need the list and the
// "should I warn?" decision without a round trip. Kept in one place so the
// plate search and the SolidsPanel cannot drift.
export const MAJOR_ALLERGENS = [
	'peanut',
	'egg',
	'milk',
	'wheat',
	'soy',
	'tree_nut',
	'fish',
	'shellfish',
	'sesame',
] as const;

export type MajorAllergen = (typeof MAJOR_ALLERGENS)[number];

export function majorAllergenLabel(id: string): string {
	return id.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/** One allergen's derived state, as the summary endpoint returns it. */
export interface AllergenState {
	id: string;
	status: 'not_started' | 'watching' | 'in_progress' | 'cleared' | 'reaction_flagged';
	exposureCount: number;
}

/**
 * The calm, non-blocking allergen-spacing notice for a plate of foods.
 *
 * Two real cases deserve a heads-up, and only these two:
 *   (a) two or more *unintroduced* major allergens on the same plate — a
 *       reaction would be impossible to attribute; and
 *   (b) one or more unintroduced major allergens while another allergen is
 *       still inside its 72-hour `watching` window — the protocol says to
 *       finish one watch before starting the next.
 *
 * A food the child has already cleared (or is mid-protocol on) never triggers
 * a false positive: only `status === 'not_started'` counts as "new".
 *
 * Returns null when there is nothing to say.
 */
export function allergenSpacingNotice(
	plateAllergens: string[],
	allergenStates: AllergenState[],
): string | null {
	const states = new Map(allergenStates.map((a) => [a.id, a]));
	const newOnPlate = [...new Set(plateAllergens)].filter(
		(a) => MAJOR_ALLERGENS.includes(a as MajorAllergen) && states.get(a)?.status === 'not_started',
	);
	const watching = allergenStates.find((a) => a.status === 'watching');

	if (newOnPlate.length >= 2) {
		return 'Two unintroduced major allergens on one plate — if a reaction shows, it will be harder to know which food. Spacing new allergens 2–3 days apart makes any reaction easy to trace.';
	}
	if (newOnPlate.length >= 1 && watching) {
		return `You are still watching ${majorAllergenLabel(watching.id)} (introduced in the last 72 hours). Spacing new allergens 2–3 days apart makes any reaction easy to trace.`;
	}
	return null;
}