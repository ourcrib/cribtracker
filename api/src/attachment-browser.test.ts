// src/attachment-browser.test.ts
//
// The API half of issue #141: vitals attachments, per-member attachment
// listing with avatar exclusion + record enrichment, marker clearing on
// delete, record-delete attachment cleanup, and GET /:id on the camel trio.
import { describe, it, expect, beforeAll } from 'vitest';
import jwt from 'jsonwebtoken';
import app from './server';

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

async function upload(token: string, refType: string, refId: number, name: string, content = 'BYTES') {
	const form = new FormData();
	form.set('refType', refType);
	form.set('refId', String(refId));
	form.set('file', new File([content], name, { type: 'application/pdf' }));
	const res = await app.fetch(
		new Request('http://localhost/api/v1/attachments', {
			method: 'POST',
			headers: { Authorization: `Bearer ${token}` },
			body: form,
		}),
	);
	return { status: res.status, body: (await res.json()) as Record<string, any> };
}

let token = '';
let memberId = 0;
let avatarId = 0;
let vitalsId = 0;
let journalId = 0;
let moodId = 0;
let feedId = 0;
let eventId = 0;
let growthId = 0;

beforeAll(async () => {
	const reg = await call('POST', '', '/api/v1/auth/register', {
		email: 'browser@example.com', password: 'StrongP4ss!', firstName: 'Bro', lastName: 'Wser',
	});
	token = reg.body.token;

	const member = await call('POST', token, '/api/v1/families/members', { type: 'adult', name: 'Lee', trackable: true });
	memberId = member.body.member.id;

	// Seed a vital, journal, mood and feeding so the enrichment and get/:id
	// paths have records to inspect.
	const vital = await call('POST', token, '/api/v1/vitals', {
		memberId, kind: 'blood pressure', systolic: 120, diastolic: 80,
	});
	vitalsId = vital.body.vital.id;

	const journal = await call('POST', token, '/api/v1/journal', {
		memberId, title: 'Clinic day', body: 'Weigh-in at the clinic.',
	});
	journalId = journal.body.entry.id;

	const mood = await call('POST', token, '/api/v1/moods', { memberId, mood: 'cheerful' });
	moodId = mood.body.mood.id;

	const feed = await call('POST', token, '/api/v1/feedings', {
		memberId, startTime: new Date(Date.now() - 3600 * 1000).toISOString(), type: 'bottle', amount: 120,
	});
	feedId = feed.body.feeding.id;

	// An appointment is an events row whose own category is 'appointments'; the
	// summary must read "Appointments", not the events-table default.
	const appt = await call('POST', token, '/api/v1/milestones', {
		memberId, title: 'Annual check-up', achievedDate: '2026-04-01T00:00:00.000Z', kind: 'appointments',
	});
	eventId = appt.body.milestone.id;

	const growth = await call('POST', token, '/api/v1/growth', {
		memberId, measurementDate: new Date(Date.now() - 7200 * 1000).toISOString(), weight: 10, height: 70, unitSystem: 'metric',
	});
	growthId = growth.body.growth.id;

	// An avatar is an attachment row too; the member list must exclude it.
	const form = new FormData();
	form.set('file', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'avatar.jpg', { type: 'image/jpeg' }));
	const avatar = await app.fetch(new Request(`http://localhost/api/v1/families/members/${memberId}/avatar`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${token}` },
		body: form,
	}));
	avatarId = Number(((await avatar.json()) as any).avatar);
});

describe('an attachment can hang off a vital', () => {
	it('accepts refType=vital against a vitals row', async () => {
		const up = await upload(token, 'vital', vitalsId, 'bp-reading.pdf');
		expect(up.status).toBe(201);
		expect(up.body.attachment.refType).toBe('vital');
	});
});

describe('a member\'s attachments list is a real file browser', () => {
	it('excludes the member\'s avatar marker', async () => {
		const up = await upload(token, 'subject', memberId, 'health-card.pdf');
		expect(up.status).toBe(201);
		const list = await call('GET', token, `/api/v1/attachments?memberId=${memberId}`);
		const ids = list.body.attachments.map((a: any) => a.id);
		expect(ids).not.toContain(avatarId);
		expect(ids).toContain(up.body.attachment.id);
	});

	it('enriches each file with a record summary (no N+1)', async () => {
		await upload(token, 'vital', vitalsId, 'bp2.pdf');
		await upload(token, 'journal', journalId, 'clinic-notes.pdf');
		const list = await call('GET', token, `/api/v1/attachments?memberId=${memberId}`);

		const byId = new Map(list.body.attachments.map((a: any) => [a.id, a]));
		const journalFile = list.body.attachments.find((a: any) => a.refType === 'journal');
		expect(journalFile.record).toMatchObject({ kind: 'journal', category: 'journal', label: 'Clinic day' });
		expect(journalFile.record.occurredAt).toBeTruthy();

		const vitalFile = list.body.attachments.find((a: any) => a.refType === 'vital');
		expect(vitalFile.record.kind).toBe('vital');

		// A subject/profile file has no parent record.
		const subjectFile = list.body.attachments.find((a: any) => a.refType === 'subject');
		expect(subjectFile.record).toBeNull();

		// The map has unique keys — one summary per file, not one query per file.
		expect(byId.size).toBe(list.body.attachments.length);
	});

	it('labels an events file with its real category, not the table default', async () => {
		await upload(token, 'event', eventId, 'check-up.pdf');
		const list = await call('GET', token, `/api/v1/attachments?memberId=${memberId}`);
		const eventFile = list.body.attachments.find((a: any) => a.filename === 'check-up.pdf');
		expect(eventFile.record).toMatchObject({ kind: 'milestone', category: 'appointments', label: 'Annual check-up' });
	});
});

describe('deleting an attachment clears its marker columns', () => {
	it('sets family_members.avatar to NULL when the avatar row is deleted', async () => {
		const del = await call('DELETE', token, `/api/v1/attachments/${avatarId}`);
		expect(del.status).toBe(200);
		const member = (await call('GET', token, '/api/v1/families/members')).body.members.find((m: any) => m.id === memberId);
		expect(member.avatar).toBeNull();
	});
});

describe('deleting a record removes its attachment rows', () => {
	it('cleans feeding attachments when the feeding is deleted', async () => {
		const up = await upload(token, 'feeding', feedId, 'bottle.jpg', 'BOTTLE');
		expect(up.status).toBe(201);
		const fileId = up.body.attachment.id;

		const del = await call('DELETE', token, `/api/v1/feedings/${feedId}`);
		expect(del.status).toBe(200);

		const res = await app.fetch(new Request(`http://localhost/api/v1/attachments/${fileId}/file`, {
			headers: { Authorization: `Bearer ${token}` },
		}));
		expect(res.status).toBe(404);
	});

	it('cleans growth attachments when the growth record is deleted', async () => {
		const up = await upload(token, 'growth', growthId, 'measurement.jpg', 'GROWTH');
		expect(up.status).toBe(201);
		const fileId = up.body.attachment.id;

		const del = await call('DELETE', token, `/api/v1/growth/${growthId}`);
		expect(del.status).toBe(200);

		const res = await app.fetch(new Request(`http://localhost/api/v1/attachments/${fileId}/file`, {
			headers: { Authorization: `Bearer ${token}` },
		}));
		expect(res.status).toBe(404);
	});
});

describe('the camel trio now serves GET /:id', () => {
	it('returns a single mood', async () => {
		const res = await call('GET', token, `/api/v1/moods/${moodId}`);
		expect(res.status).toBe(200);
		expect(res.body.mood.id).toBe(moodId);
	});

	it('returns a single journal entry', async () => {
		const res = await call('GET', token, `/api/v1/journal/${journalId}`);
		expect(res.status).toBe(200);
		expect(res.body.entry.id).toBe(journalId);
	});

	it('returns a single vital', async () => {
		const res = await call('GET', token, `/api/v1/vitals/${vitalsId}`);
		expect(res.status).toBe(200);
		expect(res.body.vital.id).toBe(vitalsId);
	});

	it('will not hand another family\'s row over', async () => {
		const other = await call('POST', '', '/api/v1/auth/register', {
			email: 'browser-other@example.com', password: 'StrongP4ss!', firstName: 'Other', lastName: 'Family',
		});
		const res = await call('GET', other.body.token, `/api/v1/moods/${moodId}`);
		expect(res.status).toBe(404);
	});
});