// routes/solids.ts
//
// Solid food, first-food and allergen tracking (issue #139).
//
// A solid meal is a *plate* of foods — each with its own response, its own
// allergen set, and (when several were served) one suspected allergen for a
// reaction — so it is its own typed table, not a `type = 'solid'` feeding row.
// `solid_meals` holds the moment (meal type, preparation, the optional
// reaction); `solid_meal_items` holds the foods, denormalised so the allergy
// summary and reaction history read without joining the catalog.
//
// The category is declared in the registry (`solids`, consumable: true), so
// `emitActivity` bills stock per meal and daily stock check-in (#137) sees it,
// with zero inventory plumbing here.
import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { type AuthEnv } from '../auth';
import { resolveTrackableMember, attachCreatedBy } from '../member-scope';
import { parsePaging } from '../paging';
import { RECORD_SKEW_MS } from '../category-registry';
import { emitActivity } from '../inventory-consume';
import { effectiveTimezone } from '../timezone';
import { removeAttachmentsForRef } from './attachments';
import {
	MAJOR_ALLERGENS,
	FOOD_GROUPS,
	DEFAULT_FIRST_FOODS_CATALOG,
	FIRST_FOODS_BY_CODE,
	majorAllergenLabel,
	type FirstFood,
	type MajorAllergen,
	type FoodGroup,
} from '../data/first-foods-catalog';

const solidRoutes = new Hono<AuthEnv>();

const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack', 'taste'] as const;
const PREPARATIONS = ['puree', 'mashed', 'finger_food', 'mixed'] as const;
const RESPONSES = ['liked', 'neutral', 'refused'] as const;
const SEVERITIES = ['mild', 'moderate', 'severe'] as const;
const ONSETS = ['minutes', 'within_2h', 'delayed_2h_plus'] as const;
const SYMPTOMS = [
	'hives', 'redness_around_mouth', 'swelling', 'vomiting', 'diarrhea',
	'fussiness', 'runny_nose', 'cough_wheeze', 'other',
] as const;

const allergenEnum = z.enum(MAJOR_ALLERGENS as unknown as [string, ...string[]]);
const foodGroupEnum = z.enum(FOOD_GROUPS as unknown as [string, ...string[]]);

// ── Schema helpers ──────────────────────────────────────────────────────────

const mealItemSchema = z.object({
	/** A built-in catalog food slug. */
	foodCode: z.string().max(80).optional(),
	/** A household custom_food id. */
	customFoodId: z.number().int().positive().optional(),
	/** Free-form name for an inline-added dish with no catalog match. */
	name: z.string().min(1).max(120).optional(),
	response: z.enum(RESPONSES).optional(),
	/** The food most suspected of causing this meal's reaction (one per meal). */
	suspectAllergen: z.boolean().optional(),
});

const createMealSchema = z.object({
	memberId: z.number().int().positive(),
	eatenAt: z.string().datetime(),
	mealType: z.enum(MEAL_TYPES).optional(),
	preparation: z.enum(PREPARATIONS).optional(),
	items: z.array(mealItemSchema).min(1).max(24),
	notes: z.string().max(5000).optional(),
	hasReaction: z.boolean().optional(),
	reactionSeverity: z.enum(SEVERITIES).optional(),
	reactionSymptoms: z.array(z.enum(SYMPTOMS)).max(9).optional(),
	reactionOnset: z.enum(ONSETS).optional(),
});

const updateMealSchema = z.object({
	eatenAt: z.string().datetime().optional(),
	mealType: z.enum(MEAL_TYPES).optional(),
	preparation: z.enum(PREPARATIONS).optional(),
	items: z.array(mealItemSchema).min(1).max(24).optional(),
	notes: z.string().max(5000).nullable().optional(),
	hasReaction: z.boolean().optional(),
	reactionSeverity: z.enum(SEVERITIES).nullable().optional(),
	reactionSymptoms: z.array(z.enum(SYMPTOMS)).max(9).nullable().optional(),
	reactionOnset: z.enum(ONSETS).nullable().optional(),
});

const customFoodSchema = z.object({
	name: z.string().min(1).max(120),
	foodGroup: foodGroupEnum.optional(),
	allergens: z.array(allergenEnum).max(9).optional(),
	ironRich: z.boolean().optional(),
	notes: z.string().max(5000).optional(),
});

const customFoodUpdateSchema = z.object({
	name: z.string().min(1).max(120).optional(),
	foodGroup: foodGroupEnum.optional(),
	allergens: z.array(allergenEnum).max(9).nullable().optional(),
	ironRich: z.boolean().optional(),
	notes: z.string().max(5000).nullable().optional(),
});

// ── Reaction summary helpers ────────────────────────────────────────────────
//
// The 9-allergen protocol is derived, never stored: every number below is read
// from logged meals so nothing can drift out of sync with the history.

export const MAJOR_ALLERGEN_IDS = MAJOR_ALLERGENS as readonly string[];

const WATCH_MS = 72 * 60 * 60 * 1000;
const CLEARED_EXPOSURES = 15;
const REPEAT_DUE_MS = 7 * 24 * 60 * 60 * 1000;
const REPEAT_NUDGE_MS = 5 * 24 * 60 * 60 * 1000;
const IRON_TARGET_LAST_7D = 3;

interface AllergenSummary {
	id: string;
	label: string;
	status: 'not_started' | 'watching' | 'in_progress' | 'cleared' | 'reaction_flagged';
	exposureCount: number;
	targetExposures: number;
	firstTriedAt: string | null;
	lastTriedAt: string | null;
	watchEndsAt: string | null;
	dueRepeat: boolean;
	latestReaction: {
		date: string;
		severity: string | null;
		symptoms: string[];
	} | null;
}

function buildExposureIndex(items: any[]): Map<string, { dates: string[]; flags: boolean[] }> {
	const byAllergen = new Map<string, { dates: string[]; flags: boolean[] }>();
	for (const item of items) {
		const allergens: string[] = typeof item.allergens === 'string' ? safeJsonArray(item.allergens) : (item.allergens ?? []);
		for (const a of allergens) {
			const entry = byAllergen.get(a) ?? { dates: [], flags: [] };
			entry.dates.push(String(item.meal_at ?? ''));
			entry.flags.push(!!item.has_reaction);
			byAllergen.set(a, entry);
		}
	}
	return byAllergen;
}

function safeJsonArray(v: unknown): string[] {
	if (Array.isArray(v)) return v.map(String);
	if (typeof v !== 'string' || !v) return [];
	try {
		const parsed = JSON.parse(v);
		return Array.isArray(parsed) ? parsed.map(String) : [];
	} catch {
		return [];
	}
}

// ── Shape a meal row to its REST form (with items hydrated) ────────────────

function shapeMeal(row: any) {
	const symptoms = safeJsonArray(row.reaction_symptoms);
	return {
		id: Number(row.id),
		memberId: Number(row.subject_id),
		eatenAt: row.eaten_at,
		mealType: row.meal_type,
		preparation: row.preparation ?? null,
		items: (row.items ?? []).map((it: any) => ({
			id: Number(it.id),
			foodCode: it.food_code ?? null,
			customFoodId: it.custom_food_id == null ? null : Number(it.custom_food_id),
			name: it.food_name,
			foodGroup: it.food_group,
			allergens: safeJsonArray(it.allergens),
			ironRich: Number(it.iron_rich ?? 0) === 1,
			response: it.response,
			suspectAllergen: Number(it.suspect_allergen ?? 0) === 1,
		})),
		hasReaction: Number(row.has_reaction ?? 0) === 1,
		reactionSeverity: row.reaction_severity ?? null,
		reactionSymptoms: symptoms,
		reactionOnset: row.reaction_onset ?? null,
		notes: row.notes ?? null,
		createdAt: row.created_at,
		createdBy: row.created_by ?? null,
		createdByName: row.created_by_name ?? null,
	};
}

// ── Custom foods (household) ────────────────────────────────────────────────

solidRoutes.post('/foods', zValidator('json', customFoodSchema), async (c) => {
	try {
		const db = c.get('db');
		const userId = c.get('userId');
		const data = c.req.valid('json');
		const dup = await db.execute({
			sql: 'SELECT id FROM custom_foods WHERE name = ? COLLATE NOCASE LIMIT 1',
			args: [data.name],
		});
		if (dup.rows.length > 0) return c.json({ error: 'That food is already in your list.' }, 409);
		const ins = await db.execute({
			sql: `INSERT INTO custom_foods (household_id, name, food_group, allergens, iron_rich, notes, created_by, created_at)
			      VALUES (1, ?, ?, ?, ?, ?, ?, ?)`,
			args: [
				data.name,
				data.foodGroup ?? 'other',
				JSON.stringify(data.allergens ?? []),
				data.ironRich ? 1 : 0,
				data.notes ?? null,
				userId,
				new Date().toISOString(),
			],
		});
		const row = (await db.execute({ sql: 'SELECT * FROM custom_foods WHERE id = ?', args: [Number(ins.lastInsertRowid)] })).rows[0];
		return c.json({ food: shapeCustomFood(row) }, 201);
	} catch (error) {
		c.get('log').error('create custom food failed', { err: error });
		return c.json({ error: 'Failed to save that food' }, 500);
	}
});

solidRoutes.put('/foods/:id{[0-9]+}', zValidator('json', customFoodUpdateSchema), async (c) => {
	try {
		const db = c.get('db');
		const id = Number(c.req.param('id'));
		const data = c.req.valid('json');
		const existing = (await db.execute({ sql: 'SELECT id FROM custom_foods WHERE id = ?', args: [id] })).rows[0];
		if (!existing) return c.json({ error: 'Food not found' }, 404);
		if (data.name) {
			const dup = await db.execute({
				sql: 'SELECT id FROM custom_foods WHERE name = ? COLLATE NOCASE AND id != ? LIMIT 1',
				args: [data.name, id],
			});
			if (dup.rows.length > 0) return c.json({ error: 'That food is already in your list.' }, 409);
		}
		const updates: string[] = [];
		const args: unknown[] = [];
		if (data.name !== undefined) { updates.push('name = ?'); args.push(data.name); }
		if (data.foodGroup !== undefined) { updates.push('food_group = ?'); args.push(data.foodGroup); }
		if (data.allergens !== undefined) { updates.push('allergens = ?'); args.push(JSON.stringify(data.allergens ?? [])); }
		if (data.ironRich !== undefined) { updates.push('iron_rich = ?'); args.push(data.ironRich ? 1 : 0); }
		if (data.notes !== undefined) { updates.push('notes = ?'); args.push(data.notes); }
		if (updates.length === 0) return c.json({ error: 'Nothing to update' }, 400);
		args.push(id);
		await db.execute({ sql: `UPDATE custom_foods SET ${updates.join(', ')} WHERE id = ?`, args });
		const row = (await db.execute({ sql: 'SELECT * FROM custom_foods WHERE id = ?', args: [id] })).rows[0];
		return c.json({ food: shapeCustomFood(row) });
	} catch (error) {
		c.get('log').error('update custom food failed', { err: error });
		return c.json({ error: 'Failed to update that food' }, 500);
	}
});

solidRoutes.delete('/foods/:id{[0-9]+}', async (c) => {
	try {
		const db = c.get('db');
		const id = Number(c.req.param('id'));
		const existing = (await db.execute({ sql: 'SELECT id FROM custom_foods WHERE id = ?', args: [id] })).rows[0];
		if (!existing) return c.json({ error: 'Food not found' }, 404);
		await db.execute({ sql: 'DELETE FROM custom_foods WHERE id = ?', args: [id] });
		return c.json({ message: 'Food removed' });
	} catch (error) {
		c.get('log').error('delete custom food failed', { err: error });
		return c.json({ error: 'Failed to remove that food' }, 500);
	}
});

function shapeCustomFood(row: any) {
	return {
		id: Number(row.id),
		name: row.name,
		foodGroup: row.food_group,
		allergens: safeJsonArray(row.allergens),
		ironRich: Number(row.iron_rich ?? 0) === 1,
		notes: row.notes ?? null,
		createdAt: row.created_at,
	};
}

// ── Catalog (built-in + household customs) ─────────────────────────────────

solidRoutes.get('/catalog', async (c) => {
	try {
		const db = c.get('db');
		const customRows = (await db.execute({ sql: 'SELECT * FROM custom_foods ORDER BY name COLLATE NOCASE' })).rows;
		const customFoods = customRows.map(shapeCustomFood);
		const foods = DEFAULT_FIRST_FOODS_CATALOG.map((f: FirstFood) => ({
			code: f.code,
			name: f.name,
			group: f.group,
			allergens: f.allergens,
			ironRich: f.ironRich,
			minAgeMonths: f.minAgeMonths,
			safetyWarning: f.safetyWarning ?? null,
			serving: f.serving,
		}));
		return c.json({
			foods,
			customFoods,
			majorAllergens: MAJOR_ALLERGENS.map((a) => ({ id: a, label: majorAllergenLabel(a) })),
			foodGroups: FOOD_GROUPS,
		});
	} catch (error) {
		c.get('log').error('list solids catalog failed', { err: error });
		return c.json({ error: 'Failed to fetch the foods catalog' }, 500);
	}
});

// ── Resolve the foods a meal body names into stored item rows ──────────────

interface ResolvedItem {
	food_code: string | null;
	custom_food_id: number | null;
	food_name: string;
	food_group: string;
	allergens: string;
	iron_rich: number;
	response: string;
	suspect_allergen: number;
}

async function resolveItems(
	db: { execute: (q: { sql: string; args?: unknown[] }) => Promise<{ rows: any[] }> },
	items: z.infer<typeof mealItemSchema>[],
): Promise<ResolvedItem[]> {
	const customIds = items.map((i) => i.customFoodId).filter((v): v is number => v != null);
	const customById = new Map<number, any>();
	if (customIds.length) {
		const rows = (await db.execute({
			sql: `SELECT * FROM custom_foods WHERE id IN (${customIds.map(() => '?').join(', ')})`,
			args: customIds,
		})).rows;
		for (const r of rows) customById.set(Number(r.id), r);
	}

	return items.map((item) => {
		// A named custom food, a built-in catalog food, or a free-text inline dish.
		const custom = item.customFoodId != null ? customById.get(item.customFoodId) : undefined;
		const builtin = item.foodCode ? FIRST_FOODS_BY_CODE[item.foodCode] : undefined;
		const foodName = custom?.name ?? builtin?.name ?? (item.name ?? '');
		const foodGroup = custom?.food_group ?? builtin?.group ?? 'other';
		const allergens: MajorAllergen[] = (custom ? safeJsonArray(custom.allergens) : (builtin?.allergens ?? [])) as MajorAllergen[];
		const ironRich = custom ? Number(custom.iron_rich ?? 0) === 1 : (builtin?.ironRich ?? false);
		return {
			food_code: item.foodCode ?? null,
			custom_food_id: item.customFoodId ?? null,
			food_name: foodName,
			food_group: foodGroup as FoodGroup,
			allergens: JSON.stringify(allergens),
			iron_rich: ironRich ? 1 : 0,
			response: item.response ?? 'neutral',
			suspect_allergen: item.suspectAllergen ? 1 : 0,
		};
	});
}

// ── Allergen summary (derived) ──────────────────────────────────────────────

function buildAllergenSummary(items: any[]): AllergenSummary[] {
	const index = buildExposureIndex(items);
	const now = Date.now();
	return MAJOR_ALLERGEN_IDS.map((id) => {
		const entry = index.get(id);
		const dates = (entry?.dates ?? []).filter(Boolean).map((d) => new Date(String(d)).getTime()).sort((a, b) => a - b);
		const flags = entry?.flags ?? [];
		const exposureCount = dates.length;
		const firstTriedAt = dates.length ? new Date(dates[0]!).toISOString() : null;
		const lastTriedAt = dates.length ? new Date(dates[dates.length - 1]!).toISOString() : null;

		// The latest reaction, and whether a reaction-free exposure follows it
		// (which clears the flag and re-arms repeat nudges).
		let latestReactionIndex = -1;
		for (let i = 0; i < dates.length; i++) {
			if (flags[i]) latestReactionIndex = i;
		}
		const hasUnclearedReaction = latestReactionIndex !== -1 && latestReactionIndex === dates.length - 1;

		let status: AllergenSummary['status'] = 'not_started';
		if (exposureCount > 0) {
			if (hasUnclearedReaction) status = 'reaction_flagged';
			else if (exposureCount >= CLEARED_EXPOSURES) status = 'cleared';
			else if (now - dates[0]! < WATCH_MS) status = 'watching';
			else status = 'in_progress';
		}

		const dueRepeat = status === 'in_progress' && now - dates[dates.length - 1]! > REPEAT_DUE_MS;
		const watchEndsAt = status === 'watching' ? new Date(dates[0]! + WATCH_MS).toISOString() : null;

		return {
			id,
			label: majorAllergenLabel(id as MajorAllergen),
			status,
			exposureCount,
			targetExposures: CLEARED_EXPOSURES,
			firstTriedAt,
			lastTriedAt,
			watchEndsAt,
			dueRepeat,
			latestReaction: hasUnclearedReaction
				? {
					date: lastTriedAt!,
					severity: null,
					symptoms: [],
				}
				: null,
		};
	});
}

// ── Summary endpoint ────────────────────────────────────────────────────────

solidRoutes.get('/summary', async (c) => {
	try {
		const db = c.get('db');
		const userId = c.get('userId');
		const memberId = Number(c.req.query('memberId') ?? 0);
		if (!memberId) return c.json({ error: 'memberId is required' }, 400);
		const scope = await resolveTrackableMember(db, userId, memberId);
		if (!scope) return c.json({ error: 'Member not found or access denied' }, 403);
		const subjectId = scope.subjectId;

		// All items for this subject across every meal, with reaction context
		// carried up from the meal for the derivation.
		const itemRows = (await db.execute({
			sql: `SELECT i.*, m.eaten_at AS meal_at, m.has_reaction
			      FROM solid_meal_items i
			      JOIN solid_meals m ON m.id = i.meal_id
			      WHERE i.subject_id = ?
			      ORDER BY m.eaten_at DESC, i.id DESC`,
			args: [subjectId],
		})).rows;

		const mealRows = (await db.execute({
			sql: 'SELECT * FROM solid_meals WHERE subject_id = ? ORDER BY eaten_at DESC',
			args: [subjectId],
		})).rows;

		// Per-food rollup, deduplicated by catalog code or custom food id (and
		// by lower-cased name for inline dishes).
		const tried = new Map<string, { foodCode: string | null; customFoodId: number | null; name: string; foodGroup: string; allergens: string[]; ironRich: boolean; timesOffered: number; firstTriedAt: string | null; lastTriedAt: string | null; lastResponse: string; hasReaction: boolean }>();
		for (const it of itemRows) {
			const key = it.food_code
				? `code:${it.food_code}`
				: it.custom_food_id != null
					? `custom:${it.custom_food_id}`
					: `name:${String(it.food_name).toLowerCase()}`;
			const existing = tried.get(key);
			const at = String(it.meal_at ?? '');
			const response = String(it.response ?? 'neutral');
			const hasReaction = Number(it.has_reaction ?? 0) === 1;
			if (!existing) {
				tried.set(key, {
					foodCode: it.food_code == null ? null : String(it.food_code),
					customFoodId: it.custom_food_id == null ? null : Number(it.custom_food_id),
					name: String(it.food_name ?? ''),
					foodGroup: String(it.food_group ?? 'other'),
					allergens: safeJsonArray(it.allergens),
					ironRich: Number(it.iron_rich ?? 0) === 1,
					timesOffered: 1,
					firstTriedAt: at || null,
					lastTriedAt: at || null,
					lastResponse: response,
					hasReaction,
				});
			} else {
				existing.timesOffered += 1;
				existing.lastTriedAt = at || existing.lastTriedAt;
				existing.lastResponse = response;
				existing.hasReaction = existing.hasReaction || hasReaction;
			}
		}
		const triedFoods = [...tried.values()];

		const allergens = buildAllergenSummary(itemRows);

		// Iron-rich meals in the last 7 local days (family clock).
		const timezone = effectiveTimezone((await db.execute({ sql: 'SELECT timezone FROM family_settings WHERE family_id = 1 LIMIT 1' })).rows[0]?.timezone ?? null);
		const weekAgoMs = Date.now() - 7 * 24 * 60 * 60 * 1000;
		let ironRichMealsLast7d = 0;
		const ironItemRows = (await db.execute({
			sql: `SELECT i.meal_id FROM solid_meal_items i
			      JOIN solid_meals m ON m.id = i.meal_id
			      WHERE i.subject_id = ? AND i.iron_rich = 1 AND m.eaten_at >= ?`,
			args: [subjectId, new Date(weekAgoMs).toISOString()],
		})).rows;
		ironRichMealsLast7d = new Set(ironItemRows.map((r) => r.meal_id)).size;

		const byGroup: Record<string, number> = {};
		for (const t of triedFoods) byGroup[t.foodGroup] = (byGroup[t.foodGroup] ?? 0) + 1;

		// "What to offer next" — calm, computed, never blocking.
		const suggestions: any[] = [];
		// 1. Repeat an in_progress allergen not offered in 5+ days.
		const repeat = allergens.find((a) => a.status === 'in_progress' && a.lastTriedAt && Date.now() - new Date(a.lastTriedAt).getTime() > REPEAT_NUDGE_MS);
		if (repeat) {
			suggestions.push({ kind: 'repeat_allergen', label: `Repeat ${repeat.label}`, detail: `${repeat.exposureCount}/${repeat.targetExposures} exposures` });
		}
		// 2. Introduce the next not_started allergen, only when none is watching.
		const watching = allergens.some((a) => a.status === 'watching');
		const nextAllergen = allergens.find((a) => a.status === 'not_started');
		if (!watching && nextAllergen) {
			suggestions.push({ kind: 'introduce_allergen', label: `Ready for a new allergen: ${nextAllergen.label}` });
		}
		// 3. Iron-rich pick when under target.
		if (ironRichMealsLast7d < IRON_TARGET_LAST_7D) {
			suggestions.push({ kind: 'iron_rich', label: 'Iron-rich pick', detail: 'Lentils, beef, or fortified oats' });
		}
		// 4. Retry a food refused 5+ days ago.
		const refused = triedFoods.find((t) => t.lastResponse === 'refused' && t.lastTriedAt && Date.now() - new Date(t.lastTriedAt).getTime() > REPEAT_NUDGE_MS);
		if (refused) {
			suggestions.push({ kind: 'retry_refused', label: `Retry ${refused.name}`, detail: 'refused over 5 days ago' });
		}

		const reactions = mealRows
			.filter((m) => Number(m.has_reaction ?? 0) === 1)
			.map((m) => ({
				id: Number(m.id),
				eatenAt: String(m.eaten_at ?? ''),
				severity: m.reaction_severity == null ? null : String(m.reaction_severity),
				onset: m.reaction_onset == null ? null : String(m.reaction_onset),
				symptoms: safeJsonArray(m.reaction_symptoms),
				notes: m.notes == null ? null : String(m.notes),
				items: itemRows.filter((i) => Number(i.meal_id) === Number(m.id)).map((i) => ({
					id: Number(i.id),
					name: String(i.food_name ?? ''),
					foodCode: i.food_code == null ? null : String(i.food_code),
					customFoodId: i.custom_food_id == null ? null : Number(i.custom_food_id),
					allergens: safeJsonArray(i.allergens),
					suspectAllergen: Number(i.suspect_allergen ?? 0) === 1,
				})),
			}));

		return c.json({
			summary: {
				progress: {
					triedCount: triedFoods.length,
					goal: 100,
					byGroup,
					ironRichMealsLast7d,
					totalMeals: mealRows.length,
				},
				allergens,
				triedFoods: triedFoods.map((t) => ({
					key: t.foodCode ? `code:${t.foodCode}` : t.customFoodId != null ? `custom:${t.customFoodId}` : `name:${t.name.toLowerCase()}`,
					foodCode: t.foodCode,
					customFoodId: t.customFoodId,
					name: t.name,
					foodGroup: t.foodGroup,
					allergens: t.allergens,
					ironRich: t.ironRich,
					timesOffered: t.timesOffered,
					firstTriedAt: t.firstTriedAt,
					lastTriedAt: t.lastTriedAt,
					lastResponse: t.lastResponse,
					hasReaction: t.hasReaction,
				})),
				suggestions: suggestions.slice(0, 4),
				reactions,
				timezone,
			},
		});
	} catch (error) {
		c.get('log').error('solids summary failed', { err: error });
		return c.json({ error: 'Failed to fetch the solids summary' }, 500);
	}
});

// ── Meal CRUD ───────────────────────────────────────────────────────────────

solidRoutes.get('/', async (c) => {
	try {
		const db = c.get('db');
		const userId = c.get('userId');
		const memberId = Number(c.req.query('memberId') ?? 0);
		if (!memberId) return c.json({ error: 'memberId is required' }, 400);
		const scope = await resolveTrackableMember(db, userId, memberId);
		if (!scope) return c.json({ error: 'Member not found or access denied' }, 403);
		const subjectId = scope.subjectId;

		const { limit, offset } = parsePaging((k) => c.req.query(k));
		const mealRows = (await db.execute({
			sql: 'SELECT * FROM solid_meals WHERE subject_id = ? ORDER BY eaten_at DESC, id DESC LIMIT ? OFFSET ?',
			args: [subjectId, limit, offset],
		})).rows;
		const total = Number(((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM solid_meals WHERE subject_id = ?', args: [subjectId] })).rows[0] as any)?.n ?? 0);

		await attachCreatedBy(db, mealRows);

		const meals = [];
		for (const m of mealRows) {
			const items = (await db.execute({ sql: 'SELECT * FROM solid_meal_items WHERE meal_id = ? ORDER BY id ASC', args: [Number(m.id)] })).rows;
			meals.push(shapeMeal({ ...m, items }));
		}
		return c.json({ meals, total, limit, offset });
	} catch (error) {
		c.get('log').error('list solid meals failed', { err: error });
		return c.json({ error: 'Failed to fetch solid meals' }, 500);
	}
});

solidRoutes.post('/', zValidator('json', createMealSchema), async (c) => {
	try {
		const db = c.get('db');
		const userId = c.get('userId');
		const data = c.req.valid('json');

		const future = new Date(data.eatenAt).getTime() - Date.now() > RECORD_SKEW_MS;
		if (future) return c.json({ error: 'That time is still in the future — schedule it instead of recording it.' }, 409);

		const scope = await resolveTrackableMember(db, userId, data.memberId);
		if (!scope) return c.json({ error: 'Member not found or access denied' }, 403);
		const subjectId = scope.subjectId;

		const items = await resolveItems(db, data.items);
		const hasReaction = data.hasReaction === true;
		if (hasReaction && !data.reactionSeverity) {
			return c.json({ error: 'Describe the reaction severity when a reaction is logged.' }, 400);
		}

		const now = new Date().toISOString();
		let mealId = 0;
		await db.transaction(async () => {
			const ins = await db.execute({
				sql: `INSERT INTO solid_meals (subject_id, eaten_at, meal_type, preparation, has_reaction, reaction_severity, reaction_symptoms, reaction_onset, notes, created_by, created_at)
				      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				args: [
					subjectId,
					data.eatenAt,
					data.mealType ?? 'taste',
					data.preparation ?? null,
					hasReaction ? 1 : 0,
					hasReaction ? data.reactionSeverity ?? null : null,
					hasReaction ? JSON.stringify(data.reactionSymptoms ?? []) : null,
					hasReaction ? data.reactionOnset ?? null : null,
					data.notes ?? null,
					userId,
					now,
				],
			});
			mealId = Number(ins.lastInsertRowid);
			for (const it of items) {
				await db.execute({
					sql: `INSERT INTO solid_meal_items (meal_id, subject_id, food_code, custom_food_id, food_name, food_group, allergens, iron_rich, response, suspect_allergen)
					      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
					args: [
						mealId,
						subjectId,
						it.food_code,
						it.custom_food_id,
						it.food_name,
						it.food_group,
						it.allergens,
						it.iron_rich,
						it.response,
						it.suspect_allergen,
					],
				});
			}
		});

		// A solid meal can bill stock (pouch, bib, wipe) through the one funnel.
		try {
			await emitActivity(db, {
				category: 'solids',
				refTable: 'solid_meals',
				refId: mealId,
				subjectId,
				attrs: { mealType: data.mealType ?? 'taste' },
				createdBy: userId,
			});
		} catch (err) {
			c.get('log').warn('solids decrement failed', { err });
		}

		const row = (await db.execute({ sql: 'SELECT * FROM solid_meals WHERE id = ?', args: [mealId] })).rows[0];
		const itemRows = (await db.execute({ sql: 'SELECT * FROM solid_meal_items WHERE meal_id = ? ORDER BY id ASC', args: [mealId] })).rows;
		await attachCreatedBy(db, [row]);
		return c.json({ message: 'Solid meal recorded', meal: shapeMeal({ ...row, items: itemRows }) }, 201);
	} catch (error) {
		c.get('log').error('create solid meal failed', { err: error });
		return c.json({ error: 'Failed to record the solid meal' }, 500);
	}
});

solidRoutes.get('/:id{[0-9]+}', async (c) => {
	try {
		const db = c.get('db');
		const userId = c.get('userId');
		const id = Number(c.req.param('id'));
		const row = (await db.execute({
			sql: `SELECT m.* FROM solid_meals m
			      JOIN subjects s ON m.subject_id = s.id
			      JOIN households h ON s.household_id = h.id
			      JOIN user_households uh ON h.id = uh.household_id
			      WHERE m.id = ? AND uh.user_id = ?`,
			args: [id, userId],
		})).rows[0];
		if (!row) return c.json({ error: 'Meal not found or access denied' }, 404);
		const itemRows = (await db.execute({ sql: 'SELECT * FROM solid_meal_items WHERE meal_id = ? ORDER BY id ASC', args: [id] })).rows;
		await attachCreatedBy(db, [row]);
		return c.json({ meal: shapeMeal({ ...row, items: itemRows }) });
	} catch (error) {
		c.get('log').error('get solid meal failed', { err: error });
		return c.json({ error: 'Failed to fetch the solid meal' }, 500);
	}
});

solidRoutes.put('/:id{[0-9]+}', zValidator('json', updateMealSchema), async (c) => {
	try {
		const db = c.get('db');
		const userId = c.get('userId');
		const id = Number(c.req.param('id'));
		const data = c.req.valid('json');

		const existing = (await db.execute({
			sql: `SELECT m.* FROM solid_meals m
			      JOIN subjects s ON m.subject_id = s.id
			      JOIN households h ON s.household_id = h.id
			      JOIN user_households uh ON h.id = uh.household_id
			      WHERE m.id = ? AND uh.user_id = ?`,
			args: [id, userId],
		})).rows[0];
		if (!existing) return c.json({ error: 'Meal not found or access denied' }, 404);

		if (data.eatenAt && new Date(data.eatenAt).getTime() - Date.now() > RECORD_SKEW_MS) {
			return c.json({ error: 'That time is still in the future.' }, 400);
		}

		const hasReaction = data.hasReaction !== undefined ? data.hasReaction : Number(existing.has_reaction ?? 0) === 1;
		if (hasReaction && (data.reactionSeverity === undefined ? (existing.reaction_severity == null) : data.reactionSeverity == null)) {
			return c.json({ error: 'Describe the reaction severity when a reaction is logged.' }, 400);
		}

		await db.transaction(async () => {
			const updates: string[] = [];
			const args: unknown[] = [];
			if (data.eatenAt !== undefined) { updates.push('eaten_at = ?'); args.push(data.eatenAt); }
			if (data.mealType !== undefined) { updates.push('meal_type = ?'); args.push(data.mealType); }
			if (data.preparation !== undefined) { updates.push('preparation = ?'); args.push(data.preparation); }
			if (data.notes !== undefined) { updates.push('notes = ?'); args.push(data.notes); }
			if (data.hasReaction !== undefined) { updates.push('has_reaction = ?'); args.push(data.hasReaction ? 1 : 0); }
			if (data.reactionSeverity !== undefined) { updates.push('reaction_severity = ?'); args.push(data.reactionSeverity); }
			if (data.reactionSymptoms !== undefined) { updates.push('reaction_symptoms = ?'); args.push(JSON.stringify(data.reactionSymptoms ?? [])); }
			if (data.reactionOnset !== undefined) { updates.push('reaction_onset = ?'); args.push(data.reactionOnset); }
			if (updates.length) {
				args.push(id);
				await db.execute({ sql: `UPDATE solid_meals SET ${updates.join(', ')} WHERE id = ?`, args });
			}

			if (data.items !== undefined) {
				const items = await resolveItems(db, data.items);
				await db.execute({ sql: 'DELETE FROM solid_meal_items WHERE meal_id = ?', args: [id] });
				for (const it of items) {
					await db.execute({
						sql: `INSERT INTO solid_meal_items (meal_id, subject_id, food_code, custom_food_id, food_name, food_group, allergens, iron_rich, response, suspect_allergen)
						      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
						args: [
							id,
							Number(existing.subject_id),
							it.food_code,
							it.custom_food_id,
							it.food_name,
							it.food_group,
							it.allergens,
							it.iron_rich,
							it.response,
							it.suspect_allergen,
						],
					});
				}
			}
		});

		const row = (await db.execute({ sql: 'SELECT * FROM solid_meals WHERE id = ?', args: [id] })).rows[0];
		const itemRows = (await db.execute({ sql: 'SELECT * FROM solid_meal_items WHERE meal_id = ? ORDER BY id ASC', args: [id] })).rows;
		await attachCreatedBy(db, [row]);
		return c.json({ message: 'Solid meal updated', meal: shapeMeal({ ...row, items: itemRows }) });
	} catch (error) {
		c.get('log').error('update solid meal failed', { err: error });
		return c.json({ error: 'Failed to update the solid meal' }, 500);
	}
});

solidRoutes.delete('/:id{[0-9]+}', async (c) => {
	try {
		const db = c.get('db');
		const userId = c.get('userId');
		const id = Number(c.req.param('id'));
		const owned = (await db.execute({
			sql: `SELECT m.id FROM solid_meals m
			      JOIN subjects s ON m.subject_id = s.id
			      JOIN households h ON s.household_id = h.id
			      JOIN user_households uh ON h.id = uh.household_id
			      WHERE m.id = ? AND uh.user_id = ?`,
			args: [id, userId],
		})).rows[0];
		if (!owned) return c.json({ error: 'Meal not found or access denied' }, 404);
		await db.execute({ sql: 'DELETE FROM solid_meal_items WHERE meal_id = ?', args: [id] });
		await db.execute({ sql: 'DELETE FROM solid_meals WHERE id = ?', args: [id] });
		await removeAttachmentsForRef(db, c.get('familyId'), 'solid_meal', id);
		return c.json({ message: 'Solid meal deleted' });
	} catch (error) {
		c.get('log').error('delete solid meal failed', { err: error });
		return c.json({ error: 'Failed to delete the solid meal' }, 500);
	}
});

export { solidRoutes };