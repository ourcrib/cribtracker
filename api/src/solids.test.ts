// src/solids.test.ts
//
// Solid food, first-food and allergen tracking (issue #139). Covers the
// catalog, meal logging, the derived 9-allergen protocol, multi-tenancy
// isolation, and the migration backfill.
import { describe, it, expect, beforeAll } from 'vitest';
import jwt from 'jsonwebtoken';
import app from './server';
import { getFamilyClient } from './namespaces';
import { FAMILY_MIGRATIONS } from './migrations';

async function call(method: string, token: string, path: string, body?: unknown) {
	const res = await app.fetch(
		new Request(`http://localhost${path}`, {
			method,
			headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
			body: body === undefined ? undefined : JSON.stringify(body),
		}),
	);
	return { status: res.status, body: (await res.json()) as Record<string, any> };
}

const now = () => new Date().toISOString();
const hoursAgo = (n: number) => new Date(Date.now() - n * 3600 * 1000).toISOString();

let token = '';
let familyId = '';
let childId = 0;
let strangerToken = '';

beforeAll(async () => {
	const reg = await call('POST', '', '/api/v1/auth/register', {
		email: 'solids@example.com', password: 'StrongP4ss!', firstName: 'Sol', lastName: 'Tester',
	});
	token = reg.body.token;
	familyId = (jwt.decode(token) as any).familyId as string;
	const child = await call('POST', token, `/api/v1/families/${familyId}/members`, {
		type: 'child', name: 'Baby', stage: 'infant', birthDate: '2026-06-01T00:00:00.000Z',
	});
	childId = child.body.member.id;

	const other = await call('POST', '', '/api/v1/auth/register', {
		email: 'solids-other@example.com', password: 'StrongP4ss!', firstName: 'Other', lastName: 'Family',
	});
	strangerToken = other.body.token;
});

describe('the solids category is registered', () => {
	it('offers solids on the infant stage', async () => {
		const list = await call('GET', token, `/api/v1/families/${familyId}/members`);
		const child = list.body.members.find((m: any) => m.id === childId);
		expect(child.categories).toContain('solids');
	});
});

describe('the first-foods catalog', () => {
	it('returns 120+ built-in foods covering all 9 major allergens', async () => {
		const res = await call('GET', token, '/api/v1/solids/catalog');
		expect(res.status).toBe(200);
		expect(res.body.foods.length).toBeGreaterThanOrEqual(120);
		const allAllergens = new Set(res.body.foods.flatMap((f: any) => f.allergens ?? []));
		for (const a of ['peanut', 'egg', 'milk', 'wheat', 'soy', 'tree_nut', 'fish', 'shellfish', 'sesame']) {
			expect(allAllergens.has(a), `catalog missing allergen ${a}`).toBe(true);
		}
		expect(res.body.majorAllergens.length).toBe(9);
	});

	it('flags honey with a botulism warning under 12 months', async () => {
		const res = await call('GET', token, '/api/v1/solids/catalog');
		const honey = res.body.foods.find((f: any) => f.code === 'honey');
		expect(honey.minAgeMonths).toBe(12);
		expect(honey.safetyWarning).toContain('botulism');
	});
});

describe('logging solid meals', () => {
	let mealId = 0;

	it('records a meal with foods and a response', async () => {
		const res = await call('POST', token, '/api/v1/solids', {
			memberId: childId,
			eatenAt: hoursAgo(1),
			mealType: 'lunch',
			preparation: 'puree',
			items: [
				{ foodCode: 'avocado', response: 'liked' },
				{ foodCode: 'oatmeal', response: 'neutral' },
			],
		});
		expect(res.status).toBe(201);
		expect(res.body.meal.items.length).toBe(2);
		expect(res.body.meal.items[0].name).toBe('Avocado');
		mealId = res.body.meal.id;
	});

	it('refuses a meal with no foods', async () => {
		const res = await call('POST', token, '/api/v1/solids', {
			memberId: childId, eatenAt: now(), items: [],
		});
		expect(res.status).toBe(400);
	});

	it('refuses a future timestamp', async () => {
		const res = await call('POST', token, '/api/v1/solids', {
			memberId: childId, eatenAt: new Date(Date.now() + 3600 * 1000).toISOString(), items: [{ foodCode: 'avocado' }],
		});
		expect(res.status).toBe(409);
	});

	it('lists meals newest first with hydrated items', async () => {
		const res = await call('GET', token, `/api/v1/solids?memberId=${childId}`);
		expect(res.status).toBe(200);
		expect(res.body.total).toBeGreaterThanOrEqual(1);
		expect(res.body.meals[0].items.length).toBeGreaterThan(0);
	});

	it('updates a meal', async () => {
		const res = await call('PUT', token, `/api/v1/solids/${mealId}`, { mealType: 'dinner' });
		expect(res.status).toBe(200);
		expect(res.body.meal.mealType).toBe('dinner');
	});

	it('deletes a meal', async () => {
		const made = await call('POST', token, '/api/v1/solids', {
			memberId: childId, eatenAt: now(), items: [{ foodCode: 'banana' }],
		});
		const res = await call('DELETE', token, `/api/v1/solids/${made.body.meal.id}`);
		expect(res.status).toBe(200);
	});
});

describe('the derived allergen protocol', () => {
	it('moves an allergen from not_started to watching on first exposure', async () => {
		await call('POST', token, '/api/v1/solids', {
			memberId: childId, eatenAt: now(), items: [{ foodCode: 'peanut_butter' }],
		});
		const res = await call('GET', token, `/api/v1/solids/summary?memberId=${childId}`);
		const peanut = res.body.summary.allergens.find((a: any) => a.id === 'peanut');
		expect(peanut.status).toBe('watching');
		expect(peanut.exposureCount).toBe(1);
	});

	it('never suggests a new allergen while one is watching', async () => {
		const res = await call('GET', token, `/api/v1/solids/summary?memberId=${childId}`);
		const suggestions = res.body.summary.suggestions ?? [];
		const introduce = suggestions.find((s: any) => s.kind === 'introduce_allergen');
		expect(introduce).toBeUndefined();
	});

	it('flags a reaction and surfaces it in the reaction log', async () => {
		await call('POST', token, '/api/v1/solids', {
			memberId: childId,
			eatenAt: now(),
			items: [{ foodCode: 'egg', suspectAllergen: true }],
			hasReaction: true,
			reactionSeverity: 'mild',
			reactionOnset: 'within_2h',
			reactionSymptoms: ['hives'],
		});
		const res = await call('GET', token, `/api/v1/solids/summary?memberId=${childId}`);
		const egg = res.body.summary.allergens.find((a: any) => a.id === 'egg');
		expect(egg.status).toBe('reaction_flagged');
		expect(res.body.summary.reactions.length).toBeGreaterThan(0);
	});
});

describe('custom foods', () => {
	let foodId = 0;

	it('creates, lists, updates and deletes a custom food', async () => {
		const made = await call('POST', token, '/api/v1/solids/foods', {
			name: 'Grandma\'s lentil stew', foodGroup: 'legume', allergens: [], ironRich: true,
		});
		expect(made.status).toBe(201);
		foodId = made.body.food.id;

		const cat = await call('GET', token, '/api/v1/solids/catalog');
		expect(cat.body.customFoods.some((f: any) => f.id === foodId)).toBe(true);

		const upd = await call('PUT', token, `/api/v1/solids/foods/${foodId}`, { ironRich: false });
		expect(upd.body.food.ironRich).toBe(false);

		const del = await call('DELETE', token, `/api/v1/solids/foods/${foodId}`);
		expect(del.status).toBe(200);
	});

	it('rejects a duplicate custom food name', async () => {
		await call('POST', token, '/api/v1/solids/foods', { name: 'Dup Dish' });
		const dup = await call('POST', token, '/api/v1/solids/foods', { name: 'dup dish' });
		expect(dup.status).toBe(409);
	});
});

describe('multi-tenancy isolation', () => {
	it('does not let another family read or write this child\'s meals', async () => {
		const read = await call('GET', strangerToken, `/api/v1/solids?memberId=${childId}`);
		expect(read.status).toBe(403);
		const write = await call('POST', strangerToken, '/api/v1/solids', {
			memberId: childId, eatenAt: now(), items: [{ foodCode: 'avocado' }],
		});
		expect(write.status).toBe(403);
	});
});

describe('migration 57 backfills solids onto existing infant profiles', () => {
	it('appends solids once, idempotently', async () => {
		const raw = getFamilyClient(familyId).raw;
		raw.prepare('UPDATE family_members SET categories = ? WHERE id = ?').run(
			JSON.stringify(['feeds', 'diapers']),
			childId,
		);
		const migration = FAMILY_MIGRATIONS.find((m) => m.version === 57)!;
		migration.run!(raw);
		migration.run!(raw);
		const row = raw.prepare('SELECT categories FROM family_members WHERE id = ?').get(childId) as { categories: string };
		const categories = JSON.parse(row.categories);
		expect(categories).toContain('solids');
		expect(categories.filter((c: string) => c === 'solids')).toHaveLength(1);
	});
});