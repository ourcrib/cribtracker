// web/src/lib/reports/solidsReport.test.ts
import { describe, it, expect } from 'vitest';
import {
	buildSolidsChecklistReport,
	filterChecklist,
	groupFoods,
	type CatalogFood,
	type SolidsSummary,
} from './solidsReport';

const catalog: CatalogFood[] = [
	{ code: 'avocado', name: 'Avocado', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 6 },
	{ code: 'peanut_butter', name: 'Peanut butter', group: 'nut_seed', allergens: ['peanut'], ironRich: false, minAgeMonths: 6 },
	{ code: 'lentils', name: 'Lentils', group: 'legume', allergens: [], ironRich: true, minAgeMonths: 6 },
	{ code: 'honey', name: 'Honey', group: 'other', allergens: [], ironRich: false, minAgeMonths: 12, safetyWarning: 'botulism' },
];

const summary: SolidsSummary = {
	progress: { triedCount: 1, goal: 100, byGroup: { fruit: 1 }, ironRichMealsLast7d: 2, totalMeals: 1 },
	allergens: [
		{ id: 'peanut', label: 'Peanut', status: 'watching', exposureCount: 1, targetExposures: 15 },
		{ id: 'egg', label: 'Egg', status: 'not_started', exposureCount: 0, targetExposures: 15 },
	],
	triedFoods: [
		{ key: 'code:avocado', foodCode: 'avocado', customFoodId: null, name: 'Avocado', foodGroup: 'fruit', allergens: [], ironRich: false, timesOffered: 3, firstTriedAt: '2026-01-01', lastTriedAt: '2026-01-03', lastResponse: 'liked', hasReaction: false },
	],
};

describe('buildSolidsChecklistReport', () => {
	it('partitions tried vs outstanding', () => {
		const r = buildSolidsChecklistReport(catalog, summary);
		expect(r.triedCount).toBe(1);
		expect(r.outstandingCount).toBe(3);
		expect(r.totalFoods).toBe(4);
		expect(r.tried[0].name).toBe('Avocado');
		expect(r.tried[0].timesOffered).toBe(3);
		expect(r.outstanding.map((f) => f.name)).toContain('Honey');
	});

	it('folds in a free-text dish with no catalog entry', () => {
		const s: SolidsSummary = {
			...summary,
			triedFoods: [
				...summary.triedFoods,
				{ key: 'name:grandma stew', foodCode: null, customFoodId: null, name: 'Grandma stew', foodGroup: 'other', allergens: [], ironRich: false, timesOffered: 1, firstTriedAt: '2026-01-01', lastTriedAt: '2026-01-01', lastResponse: 'neutral', hasReaction: false },
			],
		};
		const r = buildSolidsChecklistReport(catalog, s);
		expect(r.tried.map((f) => f.name)).toContain('Grandma stew');
		expect(r.triedCount).toBe(2);
	});

	it('computes allergen and iron rollups', () => {
		const r = buildSolidsChecklistReport(catalog, summary);
		expect(r.allergens.introducedCount).toBe(1);
		expect(r.allergens.watchingCount).toBe(1);
		expect(r.allergens.outstandingAllergens).toEqual(['egg']);
		expect(r.ironTotalCount).toBe(1); // lentils
		expect(r.ironTriedCount).toBe(0);
		expect(r.ironRichMealsLast7d).toBe(2);
	});

	it('computes per-group rollups', () => {
		const r = buildSolidsChecklistReport(catalog, summary);
		const fruit = r.groups.find((g) => g.group === 'fruit')!;
		expect(fruit.triedCount).toBe(1);
		expect(fruit.total).toBe(1);
		const legume = r.groups.find((g) => g.group === 'legume')!;
		expect(legume.outstandingCount).toBe(1);
	});
});

describe('filterChecklist', () => {
	const r = buildSolidsChecklistReport(catalog, summary);

	it('filters by view', () => {
		expect(filterChecklist(r, 'tried', 'all', '').outstanding).toEqual([]);
		expect(filterChecklist(r, 'outstanding', 'all', '').tried).toEqual([]);
	});

	it('filters by iron', () => {
		const { outstanding } = filterChecklist(r, 'outstanding', 'iron', '');
		expect(outstanding.map((f) => f.name)).toEqual(['Lentils']);
	});

	it('filters by allergen', () => {
		const { outstanding } = filterChecklist(r, 'outstanding', 'allergen', '');
		expect(outstanding.map((f) => f.name)).toEqual(['Peanut butter']);
	});

	it('filters by query, case-insensitive', () => {
		const { outstanding } = filterChecklist(r, 'outstanding', 'all', 'HONEY');
		expect(outstanding.map((f) => f.name)).toEqual(['Honey']);
	});
});

describe('groupFoods', () => {
	it('groups in a stable order', () => {
		const r = buildSolidsChecklistReport(catalog, summary);
		const groups = groupFoods(r.outstanding);
		expect(groups.map((g) => g.group)).toEqual(['legume', 'nut_seed', 'other']);
	});
});