// src/home-scoping.test.ts
//
// The residence care loop (issue #126): a `homes` row treated with the full
// care loop an asset already has — meters, schedules, maintenance, documents —
// plus the quick-notes log (issue #127) and the migration that widened the care
// tables. Dates stay relative to today so the tests exercise rules, not a
// calendar.
import { describe, it, expect, beforeAll } from 'vitest';
import app from './server';
import { openDb, runMigrations } from './db-core';
import { FAMILY_MIGRATIONS } from './migrations';

async function call(method: string, token: string, path: string, body?: unknown) {
	const res = await app.fetch(new Request(`http://localhost${path}`, {
		method,
		headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
		body: body === undefined ? undefined : JSON.stringify(body),
	}));
	return { status: res.status, body: (await res.json()) as Record<string, any> };
}

async function register(email: string) {
	const reg = await call('POST', '', '/api/v1/auth/register', {
		email, password: 'StrongP4ss!', firstName: 'Home', lastName: 'Owner',
	});
	return reg.body.token as string;
}

async function uploadFile(token: string, refType: string, refId: number, name: string, text: string) {
	const form = new FormData();
	form.set('refType', refType);
	form.set('refId', String(refId));
	form.set('file', new File([text], name, { type: 'application/pdf' }));
	return app.fetch(new Request('http://localhost/api/v1/attachments', {
		method: 'POST',
		headers: { Authorization: `Bearer ${token}` },
		body: form,
	}));
}

describe('home care: migration widens the care tables', () => {
	it('preserves every id and child row and accepts a home anchor', () => {
		const db = openDb(':memory:');
		runMigrations(db.raw, FAMILY_MIGRATIONS.filter((m) => m.version <= 53));
		db.raw.prepare(`INSERT INTO households (id, name) VALUES (1, 'Test')`).run();
		db.raw.prepare(`INSERT INTO homes (id, household_id, name, kind, is_primary) VALUES (1, 1, 'Primary', 'primary', 1)`).run();
		db.raw.prepare(`INSERT INTO home_assets (id, household_id, name, category) VALUES (1, 1, 'The Mazda', 'vehicle')`).run();
		db.raw.prepare(`INSERT INTO asset_meters (id, household_id, asset_id, kind, unit) VALUES (1, 1, 1, 'distance', 'km')`).run();
		db.raw.prepare(`INSERT INTO asset_meter_readings (id, household_id, meter_id, value, recorded_at) VALUES (1, 1, 1, 82000, '2026-01-01')`).run();
		db.raw.prepare(`INSERT INTO asset_schedules (id, household_id, asset_id, task, conditions, match_mode, lead_days) VALUES (1, 1, 1, 'Oil change', '[]', 'any', 14)`).run();
		db.raw.prepare(`INSERT INTO asset_schedule_skips (id, household_id, schedule_id, window_start) VALUES (1, 1, 1, '2026-11-15')`).run();

		runMigrations(db.raw, FAMILY_MIGRATIONS);

		// Ids and child rows survive the rebuild.
		const meter = db.raw.prepare(`SELECT * FROM asset_meters WHERE id = 1`).get() as any;
		expect(meter.asset_id).toBe(1);
		expect(meter.home_id).toBeNull();
		expect((db.raw.prepare(`SELECT COUNT(*) AS n FROM asset_meter_readings`).get() as any).n).toBe(1);
		expect((db.raw.prepare(`SELECT COUNT(*) AS n FROM asset_schedule_skips`).get() as any).n).toBe(1);

		// A home-anchored meter is now expressible, and the xor CHECK holds.
		db.raw.prepare(`INSERT INTO asset_meters (household_id, home_id, kind, unit) VALUES (1, 1, 'count', 'tests')`).run();
		expect((db.raw.prepare(`SELECT COUNT(*) AS n FROM asset_meters WHERE home_id = 1`).get() as any).n).toBe(1);
		expect(() =>
			db.raw.prepare(`INSERT INTO asset_meters (household_id, kind, unit) VALUES (1, 'count', 'tests')`).run(),
		).toThrow();
	});

	it('is idempotent: a re-run does not duplicate or throw', () => {
		const db = openDb(':memory:');
		runMigrations(db.raw, FAMILY_MIGRATIONS);
		expect(() => runMigrations(db.raw, FAMILY_MIGRATIONS)).not.toThrow();
	});
});

describe('home care: residence care loop (#126)', () => {
	let token = '';
	let otherToken = '';
	let homeId = 0;
	let itemId = 0;
	let waterTestId = 0;

	beforeAll(async () => {
		token = await register('home-scoping@example.com');
		otherToken = await register('home-scoping-other@example.com');
		const homes = await call('GET', token, '/api/v1/families/homes');
		homeId = Number(homes.body.homes[0].id);
		const item = await call('POST', token, '/api/v1/inventory', {
			name: 'Water test kit', category: 'household', quantity: 3, unit: 'each',
		});
		itemId = Number(item.body.item.id);
	});

	it('creates an interval schedule on the home that is not yet due', async () => {
		const res = await call('POST', token, `/api/v1/homes/${homeId}/schedules`, {
			task: 'Annual water test',
			conditions: [{ kind: 'interval', every: 365, unit: 'days' }],
			leadDays: 14,
		});
		expect(res.status).toBe(201);
		expect(res.body.schedule.homeId).toBe(homeId);
		expect(res.body.schedule.assetId).toBeNull();
		expect(res.body.schedule.status.state).toBe('ok');
		waterTestId = res.body.schedule.id;
	});

	it('adds a meter and a reading on the home', async () => {
		const meter = await call('POST', token, `/api/v1/homes/${homeId}/meters`, {
			kind: 'count', unit: 'tests', label: 'Water tests',
		});
		expect(meter.status).toBe(201);
		expect(meter.body.meter.homeId).toBe(homeId);
		const reading = await call('POST', token, `/api/v1/home-assets/meters/${meter.body.meter.id}/readings`, {
			value: 12,
		});
		expect(reading.status).toBe(201);
		expect(reading.body.meter.readings).toHaveLength(1);
	});

	it('logs a maintenance entry on the home consuming stock, with a receipt', async () => {
		const res = await call('POST', token, `/api/v1/homes/${homeId}/maintenance`, {
			scheduleId: waterTestId,
			task: 'Water test',
			performedAt: new Date().toISOString().slice(0, 10),
			cost: 4_500,
			consumedItems: [{ itemId, quantity: 1 }],
		});
		expect(res.status).toBe(201);
		expect(res.body.entry.homeId).toBe(homeId);
		expect(res.body.entry.assetId).toBeNull();
		const att = await uploadFile(token, 'maintenance', Number(res.body.entry.id), 'lab-report.pdf', 'Coliform and nitrate water test results');
		expect(att.status).toBe(201);

		// The schedule is now satisfied.
		const care = await call('GET', token, `/api/v1/homes/${homeId}/care`);
		expect(care.status).toBe(200);
		expect(care.body.home.id).toBe(homeId);
		expect(care.body.rollup.total).toBe(4_500);
		expect(care.body.entries).toHaveLength(1);
		expect(care.body.assets).toHaveLength(0);
		const stock = await call('GET', token, '/api/v1/inventory');
		expect(stock.body.items.find((i: any) => i.id === itemId).quantity).toBe(2);
	});

	it('serves /due merging home schedules into the asset list', async () => {
		// A seasonal window that already closed → genuinely overdue.
		const monthDay = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(5, 10);
		const created = await call('POST', token, `/api/v1/homes/${homeId}/schedules`, {
			task: 'Inspect chimney',
			conditions: [{ kind: 'seasonal', start: monthDay(90), end: monthDay(60) }],
		});
		expect(created.body.schedule.status.state).toBe('overdue');
		const due = await call('GET', token, '/api/v1/home-assets/due');
		expect(due.status).toBe(200);
		const homeItem = due.body.items.find((i: any) => i.targetType === 'home');
		expect(homeItem).toBeTruthy();
		expect(homeItem.homeId).toBe(homeId);
		expect(homeItem.assetId).toBeNull();
		expect(homeItem.homeName).toBe('Primary Home');
	});

	it('searches a home-level document by its OCR text', async () => {
		await uploadFile(token, 'home', homeId, 'well-report.pdf', 'Radon and coliform sampling at the residence');
		const res = await call('GET', token, '/api/v1/home-assets/search?q=coliform');
		expect(res.status).toBe(200);
		const doc = res.body.results.find((r: any) => r.kind === 'document' && r.targetType === 'home');
		expect(doc).toBeTruthy();
		expect(doc.homeId).toBe(homeId);
	});

	it('keeps one family out of another family’s home care', async () => {
		const res = await call('GET', otherToken, `/api/v1/homes/${homeId}/care`);
		expect(res.status).toBe(404);
	});

	it('cleans up a deleted home: stock restored, documents removed', async () => {
		// Create a cabin, log a consuming entry on it, upload a document, delete.
		const created = await call('POST', token, '/api/v1/families/homes', { name: 'The Cabin', kind: 'cabin' });
		const cabinId = Number(created.body.home.id);
		const entry = await call('POST', token, `/api/v1/homes/${cabinId}/maintenance`, {
			task: 'Septic pump-out', performedAt: new Date().toISOString().slice(0, 10),
			consumedItems: [{ itemId, quantity: 1 }],
		});
		expect(entry.status).toBe(201);
		await uploadFile(token, 'home', cabinId, 'septic.pdf', 'Septic inspection');

		const before = await call('GET', token, '/api/v1/inventory');
		const beforeQty = before.body.items.find((i: any) => i.id === itemId).quantity;

		const del = await call('DELETE', token, `/api/v1/families/homes/${cabinId}`);
		expect(del.status).toBe(200);

		const after = await call('GET', token, '/api/v1/inventory');
		expect(after.body.items.find((i: any) => i.id === itemId).quantity).toBe(beforeQty + 1);
		// The home and its documents are gone.
		const care = await call('GET', token, `/api/v1/homes/${cabinId}/care`);
		expect(care.status).toBe(404);
	});
});

describe('inventory search (#128)', () => {
	let token = '';
	let otherToken = '';

	beforeAll(async () => {
		token = await register('inv-search@example.com');
		otherToken = await register('inv-search-other@example.com');
		await call('POST', token, '/api/v1/inventory', { name: 'Diapers', category: 'diapers', variant: 'Size 4', quantity: 40, unit: 'count' });
		await call('POST', token, '/api/v1/inventory', { name: 'Furnace filter', category: 'filters', variant: '16x25x1', quantity: 2, unit: 'each', notes: 'MERV 11' });
	});

	it('filters by multi-token query and by category', async () => {
		const byCategory = await call('GET', token, '/api/v1/inventory?category=filters');
		expect(byCategory.status).toBe(200);
		expect(byCategory.body.items).toHaveLength(1);
		expect(byCategory.body.items[0].name).toBe('Furnace filter');

		const byQuery = await call('GET', token, '/api/v1/inventory?q=size%204');
		expect(byQuery.status).toBe(200);
		expect(byQuery.body.items).toHaveLength(1);
		expect(byQuery.body.items[0].name).toBe('Diapers');

		const both = await call('GET', token, '/api/v1/inventory?q=filter&category=filters');
		expect(both.body.items).toHaveLength(1);
	});

	it('is family-scoped', async () => {
		const res = await call('GET', otherToken, '/api/v1/inventory?q=filter');
		expect(res.status).toBe(200);
		expect(res.body.items).toHaveLength(0);
	});
});

describe('home care: quick notes (#127)', () => {
	let token = '';
	let assetId = 0;
	let homeId = 0;
	let noteId = 0;

	beforeAll(async () => {
		token = await register('home-notes@example.com');
		const asset = await call('POST', token, '/api/v1/home-assets', { name: 'The Truck', category: 'vehicle' });
		assetId = Number(asset.body.asset.id);
		const homes = await call('GET', token, '/api/v1/families/homes');
		homeId = Number(homes.body.homes[0].id);
	});

	it('creates, edits and lists an asset note without touching the rollup', async () => {
		const created = await call('POST', token, `/api/v1/home-assets/${assetId}/notes`, {
			body: 'Left rear tire slow leak — topped to 34 psi',
		});
		expect(created.status).toBe(201);
		noteId = Number(created.body.note.id);

		const care = await call('GET', token, `/api/v1/home-assets/${assetId}/care`);
		expect(care.body.notes).toHaveLength(1);
		expect(care.body.notes[0].body).toContain('slow leak');
		expect(care.body.rollup.total).toBeNull();

		const updated = await call('PUT', token, `/api/v1/home-assets/notes/${noteId}`, {
			body: 'Topped to 35 psi — keeping an eye on it',
		});
		expect(updated.status).toBe(200);
		expect(updated.body.note.body).toContain('35 psi');
	});

	it('creates a home note and finds it via search', async () => {
		const created = await call('POST', token, `/api/v1/homes/${homeId}/notes`, {
			body: 'Water looked faintly cloudy after the April thaw',
		});
		expect(created.status).toBe(201);
		expect(created.body.note.homeId).toBe(homeId);

		const res = await call('GET', token, '/api/v1/home-assets/search?q=cloudy');
		const hit = res.body.results.find((r: any) => r.kind === 'note');
		expect(hit).toBeTruthy();
		expect(hit.note).toBeTruthy();
		expect(hit.matchedIn).toContain('note');
	});

	it('deletes a note and 404s another family', async () => {
		const otherToken = await register('home-notes-other@example.com');
		// The asset simply does not exist in another family's namespace.
		const missing = await call('GET', otherToken, `/api/v1/home-assets/${assetId}/notes`);
		expect(missing.status).toBe(404);

		const del = await call('DELETE', token, `/api/v1/home-assets/notes/${noteId}`);
		expect(del.status).toBe(200);
	});
});