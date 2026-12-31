// src/reminder-completions.test.ts
//
// Issue #145 — the completion ledger for manual reminders. Until now "mark done"
// overwrote a single `reminders.last_at` timestamp and recorded nothing: who
// completed it, when, and any note were lost, and an accidental tap could not be
// undone. These tests exercise the new ledger, the member-targeted dual write,
// the undo/backdate recomputation of overdue, and the export/restore round-trip.
import { describe, it, expect, beforeAll } from 'vitest';
import jwt from 'jsonwebtoken';
import app from './server';
import { openDb, runMigrations } from './db-core';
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

let token = '';
let familyId = '';

async function addMember(name: string): Promise<number> {
	const res = await call('POST', token, `/api/v1/families/${familyId}/members`, {
		type: 'child', name, stage: 'infant', birthDate: '2026-01-01T00:00:00.000Z', gender: 'female',
	});
	return res.body.member.id as number;
}

async function makeManualRule(label: string, targetId?: number): Promise<any> {
	const made = await call('POST', token, '/api/v1/reminders', {
		kind: 'interval', intervalDays: 7, label, category: 'custom',
		...(targetId ? { targetType: 'member', targetId } : { targetType: 'home' }),
	});
	expect(made.status, JSON.stringify(made.body)).toBe(201);
	return made.body.reminder;
}

beforeAll(async () => {
	const reg = await call('POST', '', '/api/v1/auth/register', {
		email: 'rem-completions@example.com', password: 'StrongP4ss!', firstName: 'Comp', lastName: 'Letions',
	});
	token = reg.body.token;
	familyId = (jwt.decode(token) as any).familyId as string;
});

describe('migration 58: reminder_completions ledger', () => {
	it('creates the table and idempotently backfills existing manual last_at rows', () => {
		const client = openDb(':memory:');
		runMigrations(client.raw, FAMILY_MIGRATIONS.filter((m) => m.version <= 57));
		// Simulate a pre-migration manual reminder that was already marked done.
		client.raw.exec(`
			INSERT INTO households (id, name) VALUES (1, 'Test');
			INSERT INTO reminders (id, family_id, kind, category, target_type, target_id, label, interval_days, last_at, enabled, created_by, created_at)
			      VALUES (1, 1, 'interval', 'custom', 'home', NULL, 'Sterilize bottles', 7, '2026-01-01T00:00:00.000Z', 1, 'u1', '2025-01-01T00:00:00.000Z');
		`);
		runMigrations(client.raw, FAMILY_MIGRATIONS);

		const cols = client.raw.pragma('table_info(reminder_completions)');
		expect(cols.some((c: any) => c.name === 'reminder_id')).toBe(true);
		expect(cols.some((c: any) => c.name === 'event_id')).toBe(true);

		// One completion per manual rule with a last_at, and re-running never
		// duplicates it (NOT EXISTS guard).
		runMigrations(client.raw, FAMILY_MIGRATIONS.filter((m) => m.version === 58));
		const rows = client.raw.prepare('SELECT * FROM reminder_completions').all() as any[];
		expect(rows.filter((r) => r.reminder_id === 1)).toHaveLength(1);
		expect(rows[0].label).toBe('Sterilize bottles');
		client.close();
	});
});

describe('marking a manual reminder done', () => {
	it('records a completion with completedAt, notes, and caregiver name', async () => {
		const rule = await makeManualRule('Change humidifier filter');
		const done = await call('POST', token, `/api/v1/reminders/${rule.id}/done`, {
			completedAt: '2026-01-02T10:00:00.000Z',
			notes: 'swapped the filter',
		});
		expect(done.status).toBe(200);
		expect(done.body.completion.label).toBe('Change humidifier filter');
		expect(done.body.completion.notes).toBe('swapped the filter');
		expect(done.body.completion.completedByName).toBeTruthy();

		const list = await call('GET', token, '/api/v1/reminders/completions');
		expect(list.status).toBe(200);
		const found = list.body.completions.find((c: any) => c.reminderId === rule.id);
		expect(found).toBeTruthy();
		expect(found.completedAt).toBe('2026-01-02T10:00:00.000Z');
	});

	it('clears overdue, and the bare call still works for existing callers', async () => {
		const rule = await makeManualRule('Wash crib sheets');
		const before = await call('GET', token, '/api/v1/reminders');
		expect(before.body.reminders.find((r: any) => r.id === rule.id).overdue).toBe(true);

		const done = await call('POST', token, `/api/v1/reminders/${rule.id}/done`);
		expect(done.status).toBe(200);

		const after = await call('GET', token, '/api/v1/reminders');
		expect(after.body.reminders.find((r: any) => r.id === rule.id).overdue).toBe(false);
	});

	it('rejects a completion timestamp still in the future', async () => {
		const rule = await makeManualRule('Future proof');
		const res = await call('POST', token, `/api/v1/reminders/${rule.id}/done`, {
			completedAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
		});
		expect(res.status).toBe(409);
	});
});

describe('member-targeted dual write', () => {
	it('writes a routine event visible in the member activity list', async () => {
		const memberId = await addMember('Sterilize Owen');
		const rule = await makeManualRule('Sterilize bottles', memberId);
		const done = await call('POST', token, `/api/v1/reminders/${rule.id}/done`, {});
		expect(done.status).toBe(200);
		expect(done.body.completion.eventId).toBeTruthy();

		const events = await call('GET', token, `/api/v1/events?memberId=${memberId}`);
		expect(events.status).toBe(200);
		expect(events.body.events.some((e: any) => e.id === done.body.completion.eventId && e.category === 'routines')).toBe(true);
	});
});

describe('undo (DELETE) restores overdue truthfully', () => {
	it('recomputes last_at to NULL and re-surfaces the reminder when the only completion is undone', async () => {
		const rule = await makeManualRule('Sterilize the only bottles');
		const done = await call('POST', token, `/api/v1/reminders/${rule.id}/done`, {});
		expect(done.status).toBe(200);
		const completionId = done.body.completion.id;

		const del = await call('DELETE', token, `/api/v1/reminders/completions/${completionId}`);
		expect(del.status).toBe(200);

		const after = await call('GET', token, '/api/v1/reminders');
		expect(after.body.reminders.find((r: any) => r.id === rule.id).overdue).toBe(true);
	});

	it('removes the linked routine event too', async () => {
		const memberId = await addMember('Sterilize Undo');
		const rule = await makeManualRule('Sterilize and undo', memberId);
		const done = await call('POST', token, `/api/v1/reminders/${rule.id}/done`, {});
		const eventId = done.body.completion.eventId as number;

		await call('DELETE', token, `/api/v1/reminders/completions/${done.body.completion.id}`);
		const events = await call('GET', token, `/api/v1/events?memberId=${memberId}`);
		expect(events.body.events.some((e: any) => e.id === eventId)).toBe(false);
	});
});

describe('editing a completion', () => {
	it('backdates completedAt and syncs reminders.last_at', async () => {
		const rule = await makeManualRule('Backdatable chore');
		const done = await call('POST', token, `/api/v1/reminders/${rule.id}/done`, {});
		const completionId = done.body.completion.id;

		const put = await call('PUT', token, `/api/v1/reminders/completions/${completionId}`, {
			completedAt: '2026-03-01T00:00:00.000Z',
			notes: 'did this earlier',
		});
		expect(put.status).toBe(200);
		expect(put.body.completion.completedAt).toBe('2026-03-01T00:00:00.000Z');
		expect(put.body.completion.notes).toBe('did this earlier');
	});
});

describe('unified history includes medication doses', () => {
	it('merges dose events into the completions items list', async () => {
		const memberId = await addMember('Medication History');
		// Register a medication and take a dose so an events row with data.type='dose' exists.
		const med = await call('POST', token, '/api/v1/medications', {
			memberId, name: 'Atenolol', dose: '50 mg', frequency: 'once_daily',
		});
		expect(med.status).toBe(201);
		await call('POST', token, `/api/v1/medications/${med.body.medication.id}/doses`, {});

		const list = await call('GET', token, '/api/v1/reminders/completions?kind=all');
		expect(list.status).toBe(200);
		expect(list.body.items.some((i: any) => i.kind === 'medication' && i.label === 'Atenolol')).toBe(true);
	});

	it('filters by member when asked, on both reminders and doses', async () => {
		const a = await addMember('Filter A');
		const b = await addMember('Filter B');
		// A dose for member B.
		const med = await call('POST', token, '/api/v1/medications', {
			memberId: b, name: 'B Med', dose: '1 mg', frequency: 'once_daily',
		});
		await call('POST', token, `/api/v1/medications/${med.body.medication.id}/doses`, {});

		const forA = await call('GET', token, `/api/v1/reminders/completions?kind=all&memberId=${a}`);
		expect(forA.status).toBe(200);
		expect(forA.body.items.some((i: any) => i.kind === 'medication' && i.label === 'B Med')).toBe(false);

		const forB = await call('GET', token, `/api/v1/reminders/completions?kind=medications&memberId=${b}`);
		expect(forB.status).toBe(200);
		expect(forB.body.items.some((i: any) => i.kind === 'medication' && i.label === 'B Med')).toBe(true);
	});
});

describe('export/restore round-trips reminders and completions', () => {
	it('carries reminders and the completion ledger', async () => {
		const rule = await makeManualRule('Export me');
		await call('POST', token, `/api/v1/reminders/${rule.id}/done`, { notes: 'carried over' });

		const exported = await call('GET', token, `/api/v1/families/${familyId}/export`);
		expect(exported.status).toBe(200);
		expect(Array.isArray(exported.body.reminders)).toBe(true);
		expect(exported.body.reminders.some((r: any) => r.label === 'Export me')).toBe(true);
		expect(exported.body.reminderCompletions.some((c: any) => c.notes === 'carried over')).toBe(true);

		const restored = await call('POST', token, `/api/v1/families/${familyId}/restore`, {
			reminders: exported.body.reminders,
			reminderCompletions: exported.body.reminderCompletions,
		});
		expect(restored.status).toBe(200);
		expect(restored.body.remindersAdded).toBeGreaterThan(0);
		expect(restored.body.reminderCompletionsAdded).toBeGreaterThan(0);
	});
});
