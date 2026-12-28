// src/inventory-scheduled-route.test.ts
import { describe, it, expect, beforeAll } from 'vitest';
import jwt from 'jsonwebtoken';
import app from './server';

async function call(method: string, token: string, path: string, body?: unknown) {
	const res = await app.fetch(new Request(`http://localhost${path}`, {
		method,
		headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
		body: body === undefined ? undefined : JSON.stringify(body),
	}));
	return { status: res.status, body: (await res.json()) as Record<string, any> };
}

async function backdate(itemId: number, startedIso: string, applied: number) {
	const { getFamilyClient } = await import('./namespaces');
	const famId = (jwt.decode(token) as any).familyId as string;
	await getFamilyClient(famId).execute({
		sql: 'UPDATE inventory_items SET consume_started_at = ?, consume_cycles_applied = ? WHERE id = ?',
		args: [startedIso, applied, itemId],
	});
}

let token = '';

describe('inventory: scheduled consumption', () => {
	beforeAll(async () => {
		const reg = await call('POST', '', '/api/v1/auth/register', {
			email: 'inventory-scheduled@example.com', password: 'StrongP4ss!', firstName: 'Sched', lastName: 'Tester',
		});
		token = reg.body.token;
	});

	it('records nothing before the first cycle is up', async () => {
		const made = await call('POST', token, '/api/v1/inventory', {
			name: 'Daily contacts', category: 'baby_care', quantity: 30, consumeIntervalDays: 1,
		});
		expect(made.status).toBe(201);
		expect(made.body.item.consumeIntervalDays).toBe(1);
		expect(made.body.item.consumeStartedAt).toBeTruthy();

		const list = await call('GET', token, '/api/v1/inventory');
		const row = list.body.items.find((i: any) => i.id === made.body.item.id);
		expect(row.quantity).toBe(30);
		expect(row.ledgerQuantity).toBe(30);
	});

	it('decrements by one after each day, without anything being logged', async () => {
		const made = await call('POST', token, '/api/v1/inventory', {
			name: 'Contacts A', category: 'baby_care', quantity: 30, consumeIntervalDays: 1,
		});
		const id = made.body.item.id;
		await backdate(id, new Date(Date.now() - 1 * 86400000).toISOString(), 0);

		const list = await call('GET', token, '/api/v1/inventory');
		expect(list.body.items.find((i: any) => i.id === id).quantity).toBe(29);
	});

	it('does not decrement again when the page is simply reloaded', async () => {
		const made = await call('POST', token, '/api/v1/inventory', {
			name: 'Contacts B', category: 'baby_care', quantity: 30, consumeIntervalDays: 1,
		});
		const id = made.body.item.id;
		await backdate(id, new Date(Date.now() - 1 * 86400000).toISOString(), 0);

		await call('GET', token, '/api/v1/inventory');
		await call('GET', token, '/api/v1/inventory');
		const list = await call('GET', token, '/api/v1/inventory');
		expect(list.body.items.find((i: any) => i.id === id).quantity).toBe(29);
	});

	it('catches up every missed day rather than billing just one', async () => {
		const made = await call('POST', token, '/api/v1/inventory', {
			name: 'Contacts C', category: 'baby_care', quantity: 30, consumeIntervalDays: 1,
		});
		const id = made.body.item.id;
		await backdate(id, new Date(Date.now() - 10 * 86400000).toISOString(), 0);

		const list = await call('GET', token, '/api/v1/inventory');
		expect(list.body.items.find((i: any) => i.id === id).quantity).toBe(20);
	});

	it('leaves a fortnightly item alone until a fortnight has passed', async () => {
		const made = await call('POST', token, '/api/v1/inventory', {
			name: 'Contacts biweekly', category: 'baby_care', quantity: 6, consumeIntervalDays: 14,
		});
		const id = made.body.item.id;
		await backdate(id, new Date(Date.now() - 13 * 86400000).toISOString(), 0);
		expect((await call('GET', token, '/api/v1/inventory')).body.items.find((i: any) => i.id === id).quantity).toBe(6);

		await backdate(id, new Date(Date.now() - 14 * 86400000).toISOString(), 0);
		expect((await call('GET', token, '/api/v1/inventory')).body.items.find((i: any) => i.id === id).quantity).toBe(5);
	});

	it('counts the missed cycles towards the forecast rate', async () => {
		const made = await call('POST', token, '/api/v1/inventory', {
			name: 'Contacts D', category: 'baby_care', quantity: 30, consumeIntervalDays: 1,
		});
		const id = made.body.item.id;
		await backdate(id, new Date(Date.now() - 30 * 86400000).toISOString(), 0);

		const row = (await call('GET', token, '/api/v1/inventory')).body.items.find((i: any) => i.id === id);
		expect(row.consumptionPerDay).toBeCloseTo(1, 1);
		expect(row.daysOfCover).toBeCloseTo(0, 0);   // all 30 used
	});

	it('leaves an event-linked item on its logged path', async () => {
		const made = await call('POST', token, '/api/v1/inventory', {
			name: 'Diapers', category: 'diapers', quantity: 10, eventCategory: 'diapers', decrementPerEvent: 1,
		});
		const row = (await call('GET', token, '/api/v1/inventory')).body.items.find((i: any) => i.id === made.body.item.id);
		expect(row.consumeIntervalDays).toBeNull();
		expect(row.quantity).toBe(10);
	});

	// Contacts are the case that forced the cadence to be "how many per how many
	// days" rather than a flat one unit per N days. Both numbers are the family's
	// to set, so nothing about them is a baby assumption.
	it('uses up more than one per cycle when the family says so', async () => {
		const made = await call('POST', token, '/api/v1/inventory', {
			name: 'Contacts pair', category: 'baby_care', quantity: 90,
			consumeIntervalDays: 1, decrementPerEvent: 2,
		});
		expect(made.status).toBe(201);
		expect(made.body.item.decrementPerEvent).toBe(2);

		const id = made.body.item.id;
		await backdate(id, new Date(Date.now() - 3 * 86400000).toISOString(), 0);

		const row = (await call('GET', token, '/api/v1/inventory')).body.items.find((i: any) => i.id === id);
		expect(row.quantity).toBe(84);            // 3 days x 2, not 3 x 1
		expect(row.ledgerQuantity).toBe(84);
		expect(row.consumptionPerDay).toBeCloseTo(2, 1);
	});

	it('holds a multi-unit cadence to its own interval, not a day', async () => {
		const made = await call('POST', token, '/api/v1/inventory', {
			name: 'Filter twin pack', category: 'cleaning', quantity: 8,
			consumeIntervalDays: 14, decrementPerEvent: 2,
		});
		const id = made.body.item.id;

		// Nothing due yet, so a fortnightly item must not quietly drain a unit a day.
		await backdate(id, new Date(Date.now() - 10 * 86400000).toISOString(), 0);
		const early = (await call('GET', token, '/api/v1/inventory')).body.items.find((i: any) => i.id === id);
		expect(early.quantity).toBe(8);

		await backdate(id, new Date(Date.now() - 15 * 86400000).toISOString(), 0);
		const row = (await call('GET', token, '/api/v1/inventory')).body.items.find((i: any) => i.id === id);
		expect(row.quantity).toBe(6);            // one cycle of 2
		expect(row.consumptionPerDay).toBeCloseTo(2 / 14, 2);
	});

	it('accepts a backdated cadence and edits the item without losing its ledger or restarting an unchanged clock', async () => {
		const startedAt = new Date(Date.now() - 2 * 86400000).toISOString();
		const made = await call('POST', token, '/api/v1/inventory', {
			name: 'Dog Food', category: 'pet_food', variant: 'Acana', quantity: 92, unit: 'cups',
			decrementPerEvent: 4, consumeIntervalDays: 1, consumeStartedAt: startedAt,
		});
		expect(made.status).toBe(201);
		expect(made.body.item.consumeStartedAt).toBe(startedAt);
		expect(made.body.item.consumptionPerDay).toBe(4);
		expect(made.body.item.runoutAt).toBeTruthy();
		const id = made.body.item.id;

		const correction = await call('POST', token, `/api/v1/inventory/${id}/adjust`, {
			change: -8, reason: 'correction', note: 'Already used before setup',
		});
		expect(correction.status).toBe(200);
		const updated = await call('PUT', token, `/api/v1/inventory/${id}`, {
			variant: 'Acana large breed', leadDays: 7, notes: 'Keep the bin sealed',
			decrementPerEvent: 4, consumeIntervalDays: 1,
		});
		expect(updated.status).toBe(200);
		expect(updated.body.item.id).toBe(id);
		expect(updated.body.item.consumeStartedAt).toBe(startedAt);

		const row = (await call('GET', token, '/api/v1/inventory')).body.items.find((i: any) => i.id === id);
		expect(row.quantity).toBe(76); // 92 opening - 8 correction - 2 days x 4
		expect(row.ledgerQuantity).toBe(76);
		expect(row.consumptionPerDay).toBe(4);
		const ledger = await call('GET', token, `/api/v1/inventory/${id}/adjustments`);
		expect(ledger.body.adjustments.some((a: any) => a.reason === 'correction' && Number(a.change) === -8)).toBe(true);

		const reread = (await call('GET', token, '/api/v1/inventory')).body.items.find((i: any) => i.id === id);
		expect(reread.quantity).toBe(76);
	});

	it('backdates an existing anchor without billing the old cycles twice', async () => {
		const made = await call('POST', token, '/api/v1/inventory', {
			name: 'Cat Food', category: 'pet_food', quantity: 92, unit: 'cups',
			decrementPerEvent: 4, consumeIntervalDays: 1,
			consumeStartedAt: new Date(Date.now() - 86400000).toISOString(),
		});
		const id = made.body.item.id;
		const first = (await call('GET', token, '/api/v1/inventory')).body.items.find((i: any) => i.id === id);
		expect(first.quantity).toBe(88);

		const updated = await call('PUT', token, `/api/v1/inventory/${id}`, {
			consumeStartedAt: new Date(Date.now() - 3 * 86400000).toISOString(),
		});
		expect(updated.status).toBe(200);
		const row = (await call('GET', token, '/api/v1/inventory')).body.items.find((i: any) => i.id === id);
		expect(row.quantity).toBe(80); // two newly due days, not all three billed again
	});

	it('keeps billed cycles when an interval and its explicit past anchor change together', async () => {
		const made = await call('POST', token, '/api/v1/inventory', {
			name: 'Food with a changed cadence', category: 'pet_food', quantity: 20,
			decrementPerEvent: 1, consumeIntervalDays: 2,
			consumeStartedAt: new Date(Date.now() - 2 * 86400000).toISOString(),
		});
		const id = made.body.item.id;
		expect((await call('GET', token, '/api/v1/inventory')).body.items.find((i: any) => i.id === id).quantity).toBe(19);

		const updated = await call('PUT', token, `/api/v1/inventory/${id}`, {
			consumeIntervalDays: 1, consumeStartedAt: new Date(Date.now() - 3 * 86400000).toISOString(),
		});
		expect(updated.status).toBe(200);
		const row = (await call('GET', token, '/api/v1/inventory')).body.items.find((i: any) => i.id === id);
		expect(row.quantity).toBe(17); // three total cycles, including the one already billed
	});

	it('keeps the per-cycle amount when switching an item from logged events to a cadence', async () => {
		const made = await call('POST', token, '/api/v1/inventory', {
			name: 'Dog Food linked first', category: 'pet_food', quantity: 20,
			eventCategory: 'diapers', decrementPerEvent: 1,
		});
		const id = made.body.item.id;
		const updated = await call('PUT', token, `/api/v1/inventory/${id}`, {
			consumptionRule: null, decrementPerEvent: 4, consumeIntervalDays: 1,
			consumeStartedAt: new Date(Date.now() - 86400000).toISOString(),
		});
		expect(updated.status).toBe(200);
		expect(updated.body.item.decrementPerEvent).toBe(4);
		expect(updated.body.item.eventCategory).toBeNull();

		const row = (await call('GET', token, '/api/v1/inventory')).body.items.find((i: any) => i.id === id);
		expect(row.quantity).toBe(16);
	});

	it('refuses an update that would leave both an activity rule and a cadence', async () => {
		const made = await call('POST', token, '/api/v1/inventory', {
			name: 'One consumption path', category: 'pet_food', quantity: 20, consumeIntervalDays: 1,
		});
		const res = await call('PUT', token, `/api/v1/inventory/${made.body.item.id}`, {
			eventCategory: 'diapers', decrementPerEvent: 1,
		});
		expect(res.status).toBe(400);
		expect(JSON.stringify(res.body)).toMatch(/not both|either/i);
	});

	it('rejects a per-cycle amount that would zero out or run backwards', async () => {
		const zero = await call('POST', token, '/api/v1/inventory', {
			name: 'Broken cadence', category: 'cleaning', quantity: 10,
			consumeIntervalDays: 1, decrementPerEvent: 0,
		});
		expect(zero.status).toBe(400);

		const neg = await call('POST', token, '/api/v1/inventory', {
			name: 'Broken cadence 2', category: 'cleaning', quantity: 10,
			consumeIntervalDays: 1, decrementPerEvent: -2,
		});
		expect(neg.status).toBe(400);
	});
});
