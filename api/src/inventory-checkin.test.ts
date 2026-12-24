// src/inventory-checkin.test.ts
//
// Issue #137 — the daily stock check-in. A catch-up bills the same inventory
// rules a logged record would, backdated to the family-local day it covers,
// without inventing rows in the record tables.
import { describe, it, expect, beforeAll } from 'vitest';
import jwt from 'jsonwebtoken';
import app from './server';
import { getFamilyClient } from './namespaces';
import { NAMESPACE_HOUSEHOLD_ID } from './db-core';
import { zonedDate, zonedParts } from './timezone';
import { localDayCounts, localDayStartMs, localNoonIso, shiftLocalDate } from './inventory-checkin';

async function call(method: string, token: string, path: string, body?: unknown) {
	const res = await app.fetch(new Request(`http://localhost${path}`, {
		method,
		headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
		body: body === undefined ? undefined : JSON.stringify(body),
	}));
	return { status: res.status, body: (await res.json()) as Record<string, any> };
}

function chooseTimezone(): string {
	const candidates = ['America/New_York', 'Asia/Tokyo', 'Pacific/Kiritimati', 'Pacific/Honolulu', 'Europe/Berlin'];
	for (const candidate of candidates) {
		if (zonedParts(Date.now(), candidate).hour < 23) return candidate;
	}
	return 'UTC';
}

describe('inventory: daily stock check-in', () => {
	let token = '';
	let userId = '';
	let familyId = '';
	let memberId = 0;
	let tz = 'UTC';
	const TS = '2026-01-01T00:00:00.000Z';

	async function newItem(over: Record<string, unknown> = {}) {
		const res = await call('POST', token, '/api/v1/inventory', {
			name: 'Item', category: 'cleaning', quantity: 10, unit: 'count', ...over,
		});
		expect(res.status).toBe(201);
		return res.body.item as any;
	}

	async function inventoryRow(id: number) {
		const res = await call('GET', token, '/api/v1/inventory');
		expect(res.status).toBe(200);
		return res.body.items.find((i: any) => i.id === id) as any;
	}

	async function settings(patch: Record<string, unknown>) {
		const res = await call('PUT', token, `/api/v1/families/${familyId}/settings`, patch);
		expect(res.status).toBe(200);
		return res.body.settings as any;
	}

	beforeAll(async () => {
		tz = chooseTimezone();
		const reg = await call('POST', '', '/api/v1/auth/register', {
			email: 'inventory-checkin@example.com', password: 'StrongP4ss!', firstName: 'Check', lastName: 'In',
		});
		expect(reg.status).toBe(200);
		token = reg.body.token;
		const decoded = jwt.decode(token) as any;
		familyId = decoded.familyId as string;
		userId = String(decoded.userId);
		const member = await call('POST', token, `/api/v1/families/${familyId}/members`, {
			name: 'Maya', birthDate: '2026-01-01T00:00:00.000Z', gender: 'female',
		});
		expect(member.status).toBe(201);
		memberId = member.body.member.id;
	});

	it('defaults the check-in on and round-trips all four settings through settings and backup', async () => {
		const initial = await call('GET', token, `/api/v1/families/${familyId}/settings`);
		expect(initial.status).toBe(200);
		expect(initial.body.settings.stockCheckinEnabled).toBe(true);
		expect(initial.body.settings.stockCheckinHour).toBe(8);
		expect(initial.body.settings.stockCheckinWindow).toBe('yesterday');
		expect(initial.body.settings.stockCheckinTargets).toBeNull();

		const targets = { activities: ['diapers', 'routines'], itemIds: [42] };
		const updated = await call('PUT', token, `/api/v1/families/${familyId}/settings`, {
			stockCheckinEnabled: true,
			stockCheckinHour: 7,
			stockCheckinWindow: 'today',
			stockCheckinTargets: targets,
		});
		expect(updated.status).toBe(200);
		expect(updated.body.settings.stockCheckinEnabled).toBe(true);
		expect(updated.body.settings.stockCheckinHour).toBe(7);
		expect(updated.body.settings.stockCheckinWindow).toBe('today');
		expect(updated.body.settings.stockCheckinTargets).toEqual(targets);

		const exported = await call('GET', token, `/api/v1/families/${familyId}/export`);
		expect(exported.status).toBe(200);
		expect(exported.body.settings.stockCheckinEnabled).toBe(true);
		expect(exported.body.settings.stockCheckinHour).toBe(7);
		expect(exported.body.settings.stockCheckinWindow).toBe('today');
		expect(exported.body.settings.stockCheckinTargets).toEqual(targets);

		const restoredTargets = { activities: null, itemIds: [7, 8] };
		const restored = await call('POST', token, `/api/v1/families/${familyId}/restore`, {
			settings: {
				stockCheckinEnabled: true,
				stockCheckinHour: 5,
				stockCheckinWindow: 'yesterday',
				stockCheckinTargets: restoredTargets,
			},
		});
		expect(restored.status).toBe(200);
		const after = await call('GET', token, `/api/v1/families/${familyId}/settings`);
		expect(after.body.settings.stockCheckinEnabled).toBe(true);
		expect(after.body.settings.stockCheckinHour).toBe(5);
		expect(after.body.settings.stockCheckinWindow).toBe('yesterday');
		expect(after.body.settings.stockCheckinTargets).toEqual(restoredTargets);
	});

	it('reports disabled when explicitly turned off, then respects stock_checkin_hour and the family timezone', async () => {
		// A fresh check-in query while disabled answers with the safe defaults.
		await settings({ stockCheckinEnabled: false });
		const off = await call('GET', token, '/api/v1/inventory/checkin');
		expect(off.status).toBe(200);
		expect(off.body.enabled).toBe(false);
		expect(off.body.due).toBe(false);
		expect(off.body.prompts).toEqual([]);

		const localHour = zonedParts(Date.now(), tz).hour;
		await settings({
			stockCheckinEnabled: true,
			stockCheckinHour: localHour + 1,
			stockCheckinWindow: 'yesterday',
			stockCheckinTargets: null,
			timezone: tz,
		});
		const early = await call('GET', token, '/api/v1/inventory/checkin');
		expect(early.body.enabled).toBe(true);
		expect(early.body.due).toBe(false);
		expect(early.body.checkInHour).toBe(localHour + 1);

		await settings({ stockCheckinHour: localHour });
		const due = await call('GET', token, '/api/v1/inventory/checkin');
		expect(due.body.due).toBe(true);
		expect(due.body.window).toBe('yesterday');
		expect(due.body.forDate).toBe(shiftLocalDate(zonedDate(Date.now(), tz), -1));
		expect(due.body.completedToday).toBe(false);
	});

	it('counts logged rows on the check-in day and averages the seven completed local days', async () => {
		// A diaper rule gives the check-in a prompt to count against; its stock
		// is not what this test inspects, and it is retired afterward.
		const seed = await newItem({
			name: 'Starter diapers', category: 'diapers', quantity: 500, unit: 'count',
			consumptionRule: { sourceCategory: 'diapers', unitsPerUse: 1, amountPerUse: 1 },
		});
		const checkin = await call('GET', token, '/api/v1/inventory/checkin');
		const forDate = checkin.body.forDate as string;

		const logDiaper = async (changeTime: string) => {
			const res = await call('POST', token, '/api/v1/diapers', { memberId, changeTime, type: 'wet' });
			expect(res.status).toBe(200);
		};

		// Two on the check-in day itself.
		await logDiaper(localNoonIso(forDate, tz));
		await logDiaper(localNoonIso(forDate, tz));
		// One on each of the seven completed days before it.
		for (let k = 1; k <= 7; k++) {
			await logDiaper(localNoonIso(shiftLocalDate(forDate, -k), tz));
		}
		// Outside the window: eight days back, and today (after forDate).
		await logDiaper(localNoonIso(shiftLocalDate(forDate, -8), tz));
		await logDiaper(new Date().toISOString());

		const res = await call('GET', token, '/api/v1/inventory/checkin');
		expect(res.status).toBe(200);
		const prompt = res.body.prompts.find((p: any) => p.category === 'diapers' && p.subjectId === memberId);
		expect(prompt).toBeTruthy();
		expect(prompt.subjectName).toBe('Maya');
		expect(prompt.loggedCount).toBe(2);
		expect(prompt.sevenDayAvg).toBe(1);
		expect(prompt.categoryLabel).toBe('Diaper change');

		const deactivate = await call('PUT', token, `/api/v1/inventory/${seed.id}`, { active: false });
		expect(deactivate.status).toBe(200);
	});

	it('bills a catch-up through the same rules, backdates it, and never double-completes the day', async () => {
		const packA = await newItem({
			name: 'Diapers', variant: '3', category: 'diapers', quantity: 40, unit: 'count',
			consumptionRule: { sourceCategory: 'diapers', unitsPerUse: 1, amountPerUse: 1 },
		});
		const packB = await newItem({
			name: 'Diapers', variant: '4', category: 'diapers', quantity: 30, unit: 'count',
			consumptionRule: { sourceCategory: 'diapers', unitsPerUse: 1, amountPerUse: 1 },
		});
		const wipes = await newItem({
			name: 'Wipes', category: 'baby_care', quantity: 100, unit: 'count',
			consumptionRule: { sourceCategory: 'diapers', unitsPerUse: 1, amountPerUse: 3 },
		});
		const pail = await newItem({
			name: 'Diaper pail liners', category: 'cleaning', quantity: 10, unit: 'count',
			consumptionRule: { sourceCategory: 'diapers', unitsPerUse: 25, amountPerUse: 1 },
		});

		const checkin = await call('GET', token, '/api/v1/inventory/checkin');
		expect(checkin.status).toBe(200);
		const forDate = checkin.body.forDate as string;
		const prompt = checkin.body.prompts.find((p: any) => p.category === 'diapers' && p.subjectId === memberId);
		expect(prompt).toBeTruthy();
		expect(prompt.defaultItemId).toBeTruthy();
		expect(prompt.packs.map((p: any) => p.id)).toEqual(expect.arrayContaining([packA.id, packB.id]));
		expect(prompt.affectedRules.length).toBe(4);
		expect(prompt.affectedRules.find((r: any) => r.itemId === pail.id)).toMatchObject({
			unitsPerUse: 25, amountPerUse: 1, consumeCarry: 0,
		});

		const db = getFamilyClient(familyId);
		const countRows = async (table: string) => Number(((await db.execute({ sql: `SELECT COUNT(*) AS n FROM ${table}` })).rows[0] as any).n);
		const diapersBefore = await countRows('diapers');
		const feedingsBefore = await countRows('feedings');

		const res = await call('POST', token, '/api/v1/inventory/checkin', {
			forDate,
			entries: [{
				subjectId: memberId,
				category: 'diapers',
				attrs: {},
				missedCount: 3,
				billedItemId: packA.id,
			}],
		});
		expect(res.status).toBe(200);
		expect(res.body.alreadyCompleted).toBe(false);
		expect(res.body.status).toBe('submitted');
		expect(res.body.appliedItems).toContain('Diapers');
		expect(res.body.appliedItems).toContain('Wipes');

		// Chosen pack comes down by 3; the other size is untouched.
		expect((await inventoryRow(packA.id)).quantity).toBe(37);
		expect((await inventoryRow(packB.id)).quantity).toBe(30);
		// 3 missed changes × 3 wipes each = 9.
		expect((await inventoryRow(wipes.id)).quantity).toBe(91);
		// 3 of 25 toward the next pail liner: carry advances, nothing billed.
		const pailRow = await inventoryRow(pail.id);
		expect(pailRow.quantity).toBe(10);
		expect(pailRow.consumeCarry).toBe(3);
		// The ledger feeds the consumption forecast.
		expect((await inventoryRow(packA.id)).consumptionPerDay).toBeGreaterThan(0);

		// The ledger stamp lands on the check-in's local calendar day.
		for (const id of [packA.id, wipes.id]) {
			const ledger = await call('GET', token, `/api/v1/inventory/${id}/adjustments`);
			const used = ledger.body.adjustments.find((a: any) => a.reason === 'used');
			expect(used).toBeTruthy();
			expect(zonedDate(Date.parse(used.created_at), tz)).toBe(forDate);
			expect(used.ref_table).toBe('inventory_catchups');
		}

		// No synthetic rows in the record tables.
		expect(await countRows('diapers')).toBe(diapersBefore);
		expect(await countRows('feedings')).toBe(feedingsBefore);

		// Completing the day removes it from the due set.
		const after = await call('GET', token, '/api/v1/inventory/checkin');
		expect(after.body.completedToday).toBe(true);
		expect(after.body.due).toBe(false);

		// A second caregiver in the same family cannot bill the same day twice.
		const guest = await call('POST', '', '/api/v1/auth/register', {
			email: 'inventory-checkin-guest@example.com', password: 'StrongP4ss!', firstName: 'Second', lastName: 'Caregiver',
		});
		expect(guest.status).toBe(200);
		const guestEmail = 'inventory-checkin-guest@example.com';
		await db.execute({
			sql: `INSERT INTO family_invitations (family_id, email, inviter_user_id, token, status, created_at)
			      VALUES (?, ?, ?, ?, 'pending', ?)`,
			args: [NAMESPACE_HOUSEHOLD_ID, guestEmail, userId, 'tok-checkin-guest', TS],
		});
		const joined = await call('POST', guest.body.token, '/api/v1/families/join', {
			familyId, token: 'tok-checkin-guest',
		});
		expect(joined.status).toBe(200);
		const guestToken = joined.body.token as string;

		const duplicate = await call('POST', guestToken, '/api/v1/inventory/checkin', {
			forDate,
			entries: [{ subjectId: memberId, category: 'diapers', attrs: {}, missedCount: 2, billedItemId: packA.id }],
		});
		expect(duplicate.status).toBe(200);
		expect(duplicate.body.alreadyCompleted).toBe(true);
		expect(String(duplicate.body.message)).toMatch(/already completed/i);
		expect((await inventoryRow(packA.id)).quantity).toBe(37);
		expect((await inventoryRow(wipes.id)).quantity).toBe(91);
	});

	it('lists opted-in standalone items and deducts itemEntries as catch-up usage', async () => {
		const standalone = await newItem({ name: 'Laundry pods', category: 'cleaning', quantity: 50, unit: 'count' });
		const checkinSettings = await call('PUT', token, `/api/v1/families/${familyId}/settings`, {
			stockCheckinEnabled: true,
			stockCheckinWindow: 'yesterday',
			stockCheckinTargets: { activities: ['diapers'], itemIds: [standalone.id] },
		});
		expect(checkinSettings.status).toBe(200);

		const checkin = await call('GET', token, '/api/v1/inventory/checkin');
		expect(checkin.status).toBe(200);
		const item = checkin.body.standaloneItems.find((i: any) => i.itemId === standalone.id);
		expect(item).toMatchObject({
			itemId: standalone.id, name: 'Laundry pods', variant: null, unit: 'count', quantity: 50,
		});

		const today = zonedDate(Date.now(), tz);
		const forDate = shiftLocalDate(today, -2);
		const res = await call('POST', token, '/api/v1/inventory/checkin', {
			forDate,
			entries: [],
			itemEntries: [{ itemId: standalone.id, usedQuantity: 4 }],
		});
		expect(res.status).toBe(200);
		expect(res.body.alreadyCompleted).toBe(false);
		expect(res.body.status).toBe('submitted');
		expect(res.body.appliedItems).toContain('Laundry pods');
		expect((await inventoryRow(standalone.id)).quantity).toBe(46);

		const ledger = await call('GET', token, `/api/v1/inventory/${standalone.id}/adjustments`);
		const used = ledger.body.adjustments.find((a: any) => a.reason === 'used');
		expect(used).toBeTruthy();
		expect(Number(used.change)).toBe(-4);
		expect(String(used.note)).toMatch(/Daily check-in estimate/);
		expect(zonedDate(Date.parse(used.created_at), tz)).toBe(forDate);

		const db = getFamilyClient(familyId);
		const rows = (await db.execute({
			sql: 'SELECT reason, source, change FROM inventory_adjustments WHERE item_id = ? AND reason = ?',
			args: [standalone.id, 'used'],
		})).rows as any[];
		expect(rows.length).toBe(1);
		expect(String(rows[0].source)).toBe('catchup');
	});

	it('shifts calendar dates and buckets local day starts across timezones in the pure helpers', () => {
		expect(shiftLocalDate('2026-12-23', -1)).toBe('2026-12-22');
		expect(shiftLocalDate('2026-03-01', -1)).toBe('2026-02-28');
		expect(shiftLocalDate('2024-03-01', -1)).toBe('2024-02-29');
		// 2026-01-15 00:00 in New York is 05:00 UTC (EST).
		expect(new Date(localDayStartMs('2026-01-15', 'America/New_York')).toISOString()).toBe('2026-01-15T05:00:00.000Z');
		// ...and 04:00 UTC in July (EDT).
		expect(new Date(localDayStartMs('2026-07-15', 'America/New_York')).toISOString()).toBe('2026-07-15T04:00:00.000Z');
		expect(localNoonIso('2026-01-15', 'America/New_York')).toBe('2026-01-15T17:00:00.000Z');

		const rows = [
			{ at: '2026-01-15T05:30:00.000Z' }, // Jan 15 local (NY)
			{ at: '2026-01-15T04:30:00.000Z' }, // Jan 14 local (NY)
			{ at: '2026-01-15T06:00:00.000Z' }, // Jan 15 local
			{ at: 'not-a-date' },
		];
		const counts = localDayCounts(rows, (r: any) => r.at, 'America/New_York');
		expect(counts.get('2026-01-15')).toBe(2);
		expect(counts.get('2026-01-14')).toBe(1);
	});
});
