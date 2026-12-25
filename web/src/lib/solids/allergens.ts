// web/src/lib/solids/allergens.ts
//
// The 9 major allergens, client-side. The server is the source of truth (it
// derives every status from logged meals), but the pickers and the spacing
// heads-up need the list without a round trip. Kept in one place so the plate
// search and the SolidsPanel cannot drift.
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