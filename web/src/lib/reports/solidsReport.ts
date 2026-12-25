// web/src/lib/reports/solidsReport.ts
//
// The pure "Tried vs. Outstanding" checklist for the Solid Foods report
// (issue #139). Takes the catalog (built-in + household custom foods) and the
// derived summary, and partitions every food into tried vs. outstanding, with
// per-group and per-allergen rollups. No I/O here — the page fetches, this
// computes, so the whole thing is unit-testable.

export type FoodGroup =
	| 'fruit'
	| 'vegetable'
	| 'grain'
	| 'protein'
	| 'dairy'
	| 'legume'
	| 'nut_seed'
	| 'herb_spice'
	| 'other';

export const FOOD_GROUP_LABELS: Record<FoodGroup, string> = {
	fruit: 'Fruit',
	vegetable: 'Vegetable',
	grain: 'Grain',
	protein: 'Protein',
	dairy: 'Dairy',
	legume: 'Legume',
	nut_seed: 'Nut & seed',
	herb_spice: 'Herb & spice',
	other: 'Other',
};

export interface CatalogFood {
	code?: string;
	customFoodId?: number;
	name: string;
	group: string;
	allergens: string[];
	ironRich: boolean;
	minAgeMonths?: number;
	safetyWarning?: string | null;
}

export interface TriedFood {
	key: string;
	foodCode: string | null;
	customFoodId: number | null;
	name: string;
	foodGroup: string;
	allergens: string[];
	ironRich: boolean;
	timesOffered: number;
	firstTriedAt: string | null;
	lastTriedAt: string | null;
	lastResponse: string;
	hasReaction: boolean;
}

export interface AllergenState {
	id: string;
	label: string;
	status: 'not_started' | 'watching' | 'in_progress' | 'cleared' | 'reaction_flagged';
	exposureCount: number;
	targetExposures: number;
}

export interface SolidsSummary {
	progress: { triedCount: number; goal: number; byGroup: Record<string, number>; ironRichMealsLast7d: number; totalMeals: number };
	allergens: AllergenState[];
	triedFoods: TriedFood[];
}

export interface ChecklistFood {
	key: string;
	name: string;
	group: string;
	allergens: string[];
	ironRich: boolean;
	minAgeMonths: number | null;
	safetyWarning: string | null;
	// Tried-only fields.
	timesOffered: number;
	firstTriedAt: string | null;
	lastTriedAt: string | null;
	lastResponse: string;
	hasReaction: boolean;
}

export interface GroupRollup {
	group: string;
	label: string;
	triedCount: number;
	outstandingCount: number;
	total: number;
}

export interface AllergenRollup {
	introducedCount: number;
	clearedCount: number;
	watchingCount: number;
	inProgressCount: number;
	reactionCount: number;
	outstandingAllergens: string[];
	introducedAllergens: string[];
}

export interface SolidsChecklistReport {
	tried: ChecklistFood[];
	outstanding: ChecklistFood[];
	triedCount: number;
	outstandingCount: number;
	totalFoods: number;
	ironTriedCount: number;
	ironTotalCount: number;
	ironRichMealsLast7d: number;
	groups: GroupRollup[];
	allergens: AllergenRollup;
	/** The full 9-allergen states, for the tried/in-progress side of the card. */
	allergenStates: AllergenState[];
}

export type SolidsView = 'all' | 'tried' | 'outstanding';
export type SolidsFilter = 'all' | 'allergen' | 'iron' | 'reaction' | 'refused' | FoodGroup;

const MAJOR_ALLERGENS = [
	'peanut', 'egg', 'milk', 'wheat', 'soy', 'tree_nut', 'fish', 'shellfish', 'sesame',
];

function foodKey(f: { code?: string; customFoodId?: number; name: string }): string {
	if (f.code) return `code:${f.code}`;
	if (f.customFoodId != null) return `custom:${f.customFoodId}`;
	return `name:${f.name.toLowerCase()}`;
}

/**
 * Build the tried/outstanding checklist from the catalog and the summary.
 *
 * The catalog is the universe of *known* foods (built-in + household custom);
 * any free-text dish the child logged that has no catalog entry is folded in
 * from `summary.triedFoods` so it is not silently dropped from the "tried"
 * side. A food is "tried" when the summary has a rollup for it.
 */
export function buildSolidsChecklistReport(
	catalog: CatalogFood[],
	summary: SolidsSummary | null,
): SolidsChecklistReport {
	const triedByKey = new Map<string, TriedFood>();
	for (const t of summary?.triedFoods ?? []) triedByKey.set(t.key, t);

	const tried: ChecklistFood[] = [];
	const outstanding: ChecklistFood[] = [];
	const seen = new Set<string>();

	// Catalog foods first (built-in + custom), in catalog order.
	for (const f of catalog) {
		const key = foodKey(f);
		if (seen.has(key)) continue;
		seen.add(key);
		const t = triedByKey.get(key);
		if (t) {
			tried.push({
				key,
				name: t.name,
				group: t.foodGroup,
				allergens: t.allergens,
				ironRich: t.ironRich,
				minAgeMonths: f.minAgeMonths ?? null,
				safetyWarning: f.safetyWarning ?? null,
				timesOffered: t.timesOffered,
				firstTriedAt: t.firstTriedAt,
				lastTriedAt: t.lastTriedAt,
				lastResponse: t.lastResponse,
				hasReaction: t.hasReaction,
			});
		} else {
			outstanding.push({
				key,
				name: f.name,
				group: f.group,
				allergens: f.allergens,
				ironRich: f.ironRich,
				minAgeMonths: f.minAgeMonths ?? null,
				safetyWarning: f.safetyWarning ?? null,
				timesOffered: 0,
				firstTriedAt: null,
				lastTriedAt: null,
				lastResponse: '',
				hasReaction: false,
			});
		}
	}

	// Free-text dishes the child logged that have no catalog entry.
	for (const t of summary?.triedFoods ?? []) {
		if (seen.has(t.key)) continue;
		seen.add(t.key);
		tried.push({
			key: t.key,
			name: t.name,
			group: t.foodGroup,
			allergens: t.allergens,
			ironRich: t.ironRich,
			minAgeMonths: null,
			safetyWarning: null,
			timesOffered: t.timesOffered,
			firstTriedAt: t.firstTriedAt,
			lastTriedAt: t.lastTriedAt,
			lastResponse: t.lastResponse,
			hasReaction: t.hasReaction,
		});
	}

	// Per-group rollups, in a stable order.
	const groupOrder: FoodGroup[] = ['fruit', 'vegetable', 'grain', 'protein', 'dairy', 'legume', 'nut_seed', 'herb_spice', 'other'];
	const groups: GroupRollup[] = groupOrder.map((g) => {
		const inGroup = [...tried, ...outstanding].filter((f) => f.group === g);
		const triedCount = inGroup.filter((f) => f.timesOffered > 0).length;
		return {
			group: g,
			label: FOOD_GROUP_LABELS[g],
			triedCount,
			outstandingCount: inGroup.length - triedCount,
			total: inGroup.length,
		};
	}).filter((g) => g.total > 0);

	// Allergen rollup.
	const allergens = summary?.allergens ?? [];
	const introduced = allergens.filter((a) => a.status !== 'not_started');
	const allergenRollup: AllergenRollup = {
		introducedCount: introduced.length,
		clearedCount: allergens.filter((a) => a.status === 'cleared').length,
		watchingCount: allergens.filter((a) => a.status === 'watching').length,
		inProgressCount: allergens.filter((a) => a.status === 'in_progress').length,
		reactionCount: allergens.filter((a) => a.status === 'reaction_flagged').length,
		outstandingAllergens: allergens.filter((a) => a.status === 'not_started').map((a) => a.id),
		introducedAllergens: introduced.map((a) => a.id),
	};

	const ironTried = tried.filter((f) => f.ironRich);
	const ironOutstanding = outstanding.filter((f) => f.ironRich);

	return {
		tried,
		outstanding,
		triedCount: tried.length,
		outstandingCount: outstanding.length,
		totalFoods: tried.length + outstanding.length,
		ironTriedCount: ironTried.length,
		ironTotalCount: ironTried.length + ironOutstanding.length,
		ironRichMealsLast7d: summary?.progress?.ironRichMealsLast7d ?? 0,
		groups,
		allergens: allergenRollup,
		allergenStates: allergens,
	};
}

/** Filter the checklist by view + attribute filter + a case-insensitive query. */
export function filterChecklist(
	report: SolidsChecklistReport,
	view: SolidsView,
	filter: SolidsFilter,
	query: string,
): { tried: ChecklistFood[]; outstanding: ChecklistFood[] } {
	const q = query.trim().toLowerCase();
	const matches = (f: ChecklistFood): boolean => {
		if (q && !f.name.toLowerCase().includes(q)) return false;
		switch (filter) {
			case 'allergen': return f.allergens.some((a) => MAJOR_ALLERGENS.includes(a));
			case 'iron': return f.ironRich;
			case 'reaction': return f.hasReaction;
			case 'refused': return f.lastResponse === 'refused';
			case 'all': return true;
			default: return f.group === filter;
		}
	};

	const tried = view === 'outstanding' ? [] : report.tried.filter(matches);
	const outstanding = view === 'tried' ? [] : report.outstanding.filter(matches);
	return { tried, outstanding };
}

/** Group a food list by food group, in a stable order. */
export function groupFoods(foods: ChecklistFood[]): { group: string; label: string; foods: ChecklistFood[] }[] {
	const order: FoodGroup[] = ['fruit', 'vegetable', 'grain', 'protein', 'dairy', 'legume', 'nut_seed', 'herb_spice', 'other'];
	const byGroup = new Map<string, ChecklistFood[]>();
	for (const f of foods) {
		const list = byGroup.get(f.group) ?? [];
		list.push(f);
		byGroup.set(f.group, list);
	}
	return order
		.filter((g) => byGroup.has(g))
		.map((g) => ({ group: g, label: FOOD_GROUP_LABELS[g], foods: byGroup.get(g)! }));
}