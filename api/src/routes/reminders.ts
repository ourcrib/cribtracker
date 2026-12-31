import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { type AuthEnv } from '../auth';
import {
	evaluateReminder,
	familyOptionValues,
	parseConditions,
	parseMatch,
	validateConditions,
	type ReminderCondition,
} from '../reminder-conditions';
import { reminderCatalog, RECORD_SKEW_MS } from '../category-registry';
import { resolveTrackableMember } from '../member-scope';
import { createEvent } from './events';
import { removeAttachmentsForRef } from './attachments';

const reminderRoutes = new Hono<AuthEnv>();

const conditionSchema = z.object({
	category: z.string().min(1).max(40),
	values: z.array(z.string().min(1).max(60)).max(20).optional(),
});

const createReminderSchema = z.object({
	kind: z.enum(['inactivity', 'interval']),
	category: z.string().max(40).optional(),
	// A rule may watch several things at once ("no pump or feed in 3h"), and the
	// conditions combine as 'any' (either counts) or 'all' (only the whole set).
	conditions: z.array(conditionSchema).min(1).max(10).optional(),
	match: z.enum(['any', 'all']).optional(),
	targetType: z.enum(['member', 'home']).default('member'),
	targetId: z.number().optional(),
	label: z.string().max(200).optional(),
	hours: z.number().int().positive().optional(),
	intervalDays: z.number().int().positive().optional(),
});

const updateReminderSchema = z.object({
	kind: z.enum(['inactivity', 'interval']).optional(),
	category: z.string().max(40).nullable().optional(),
	conditions: z.array(conditionSchema).min(1).max(10).nullable().optional(),
	match: z.enum(['any', 'all']).optional(),
	targetType: z.enum(['member', 'home']).optional(),
	targetId: z.number().nullable().optional(),
	label: z.string().max(200).nullable().optional(),
	hours: z.number().int().positive().nullable().optional(),
	intervalDays: z.number().int().positive().nullable().optional(),
	enabled: z.boolean().optional(),
});

const getUserId = (c: any) => c.get('userId') as string;

async function familyAccess(db: any, familyId: number, userId: string): Promise<boolean> {
	const res = await db.execute({
		sql: 'SELECT household_id FROM user_households WHERE user_id = ? AND household_id = ? LIMIT 1',
		args: [userId, familyId],
	});
	return res.rows.length > 0;
}

function shape(r: any, ev: { overdue: boolean; since: number | null }) {
	// Legacy rows (the old single-category model) stored a free `kind` like
	// 'diaper' and no `conditions`. Normalize to the two real kinds and read
	// `conditions` for BOTH inactivity and interval rules — `evaluateReminder`
	// already does, so `shape()` must agree or an interval rule backed by a
	// category comes back from GET/PUT with `conditions: []`.
	const normalizedKind: 'inactivity' | 'interval' =
		r?.kind === 'inactivity' || r?.kind === 'interval'
			? r.kind
			: r?.interval_days ? 'interval' : 'inactivity';
	const legacyCat = normalizedKind === 'inactivity' && r?.kind !== 'inactivity' && r?.kind !== 'interval'
		? (r?.category ?? r?.kind ?? null)
		: (normalizedKind === 'inactivity' ? r?.category : null);
	const conditions: ReminderCondition[] = parseConditions(r?.conditions, legacyCat);
	return {
		id: Number(r?.id),
		kind: normalizedKind,
		category: r?.category,
		conditions,
		match: parseMatch(r?.match_mode),
		targetType: r?.target_type,
		targetId: r?.target_id ? Number(r.target_id) : null,
		label: r?.label,
		hours: r?.hours ? Number(r.hours) : null,
		intervalDays: r?.interval_days ? Number(r.interval_days) : null,
		lastAt: r?.last_at,
		enabled: Number(r?.enabled ?? 1) === 1,
		overdue: ev.overdue,
		since: ev.since ? new Date(ev.since).toISOString() : null,
		// Rules are family-wide, so the UI must be able to attribute them.
		createdBy: r?.created_by ?? null,
		createdByName: r?.creator_first_name ?? null,
		// Who last completed this rule (from the completion ledger), so the UI
		// can say "Last done Apr 12 by Sam" rather than only a bare timestamp.
		lastCompletedByName: r?.last_completed_by_name ?? null,
	};
}

// A completion is marked done with an optional backdated time and note. The
// whole body is optional so the existing bare `POST /reminders/:id/done`
// callers still work unchanged.
const doneReminderSchema = z.object({
	completedAt: z.string().datetime().optional(),
	notes: z.string().max(2000).optional(),
}).optional();

// The label a completion snapshots, so the history reads even after the rule is
// deleted (its columns and possibly the row itself are then gone).
function snapshotLabel(r: any): string {
	return r?.label?.trim() || r?.category?.trim() || 'Reminder';
}

/** Shape a stored completion row with caregiver and member display names. */
async function shapeCompletion(db: any, row: any) {
	let completedByName: string | null = null;
	if (row?.completed_by) {
		const u = (await db.execute({
			sql: 'SELECT first_name FROM users WHERE id = ? LIMIT 1',
			args: [String(row.completed_by)],
		})).rows[0] as { first_name?: string } | undefined;
		completedByName = u?.first_name ?? null;
	}
	let memberName: string | null = null;
	if (row?.target_type === 'member' && row?.target_id) {
		const m = (await db.execute({
			sql: 'SELECT name FROM family_members WHERE id = ? LIMIT 1',
			args: [Number(row.target_id)],
		})).rows[0] as { name?: string } | undefined;
		memberName = m?.name ?? null;
	}
	return {
		id: Number(row.id),
		reminderId: row.reminder_id ? Number(row.reminder_id) : null,
		targetType: row.target_type ?? null,
		targetId: row.target_id ? Number(row.target_id) : null,
		label: row.label,
		completedAt: row.completed_at,
		notes: row.notes ?? null,
		eventId: row.event_id ? Number(row.event_id) : null,
		completedBy: row.completed_by ?? null,
		completedByName,
		memberName,
	};
}

/** Sync `reminders.last_at` to the newest completion for a rule. */
async function syncLastAt(db: any, reminderId: number): Promise<void> {
	const res = await db.execute({
		sql: 'SELECT MAX(completed_at) AS mx FROM reminder_completions WHERE reminder_id = ?',
		args: [reminderId],
	});
	const mx = (res.rows[0] as { mx?: string | null } | undefined)?.mx ?? null;
	await db.execute({
		sql: 'UPDATE reminders SET last_at = ? WHERE id = ?',
		args: [mx, reminderId],
	});
}

// GET /catalog — what a rule can watch, with the option values each accepts.
// The web builds its picker from this rather than a hard-coded list, so a new
// category or a family's own routine option shows up without a code change.
reminderRoutes.get('/catalog', async (c) => {
	const db = c.get('db');
	const custom = await familyOptionValues(db);
	return c.json({ categories: reminderCatalog(custom) });
});

// GET / — list the caller's family reminders with live overdue status.
reminderRoutes.get('/', async (c) => {
	const db = c.get('db');
	const userId = getUserId(c);
	const famRes = await db.execute({ sql: 'SELECT household_id FROM user_households WHERE user_id = ?', args: [userId] });
	const fam = famRes.rows[0];
	if (!fam) return c.json({ reminders: [] });
	const familyId = Number((fam as any).household_id);

	const res = await db.execute({
		sql: `SELECT r.*, u.first_name AS creator_first_name,
		             (SELECT uc.first_name FROM reminder_completions lc
		               JOIN users uc ON uc.id = lc.completed_by
		               WHERE lc.reminder_id = r.id
		               ORDER BY lc.completed_at DESC, lc.id DESC LIMIT 1) AS last_completed_by_name
		      FROM reminders r
		      LEFT JOIN users u ON u.id = r.created_by
		      WHERE r.family_id = ? ORDER BY r.created_at`,
		args: [familyId],
	});
	const reminders: any[] = [];
	for (const r of res.rows as any[]) {
		const ev = await evaluateReminder(db, r);
		reminders.push(shape(r, ev));
	}
	return c.json({ reminders });
});

// POST / — create a reminder (any family member).
reminderRoutes.post('/', zValidator('json', createReminderSchema), async (c) => {
	const db = c.get('db');
	const userId = getUserId(c);
	const famRes = await db.execute({ sql: 'SELECT household_id FROM user_households WHERE user_id = ?', args: [userId] });
	const fam = famRes.rows[0];
	if (!fam) return c.json({ error: 'Not a member of any family' }, 403);
	const familyId = Number((fam as any).household_id);

	const v = c.req.valid('json');

	// A rule's conditions are optional for an interval rule — empty means a
	// manual chore completed with "mark done" — but an inactivity rule needs at
	// least one. Accept the legacy single `category` so an older client works.
	let conditions: ReminderCondition[] = [];
	if (v.kind === 'inactivity') {
		conditions = v.conditions ?? (v.category ? [{ category: v.category }] : []);
		if (!v.hours) return c.json({ error: 'Choose how many hours is too long.' }, 400);
	} else {
		if (!v.intervalDays) return c.json({ error: 'Choose how many days apart.' }, 400);
		conditions = v.conditions ?? [];
	}
	if (conditions.length) {
		const custom = await familyOptionValues(db);
		const invalid = validateConditions(conditions, custom);
		if (invalid) return c.json({ error: invalid }, 400);
	} else if (v.kind === 'inactivity') {
		return c.json({ error: 'Choose at least one thing to watch.' }, 400);
	}

	const ins = await db.execute({
		sql: `INSERT INTO reminders (family_id, kind, category, conditions, match_mode, target_type, target_id, label, hours, interval_days, last_at, enabled, created_by, created_at)
		      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		args: [
			familyId,
			v.kind,
			// The first condition's category stays in `category` so the existing
			// index and any older reader still see something meaningful.
			conditions[0]?.category ?? v.category ?? null,
			conditions.length ? JSON.stringify(conditions) : null,
			parseMatch(v.match),
			v.targetType,
			v.targetId || null,
			v.label || null,
			v.hours ?? null,
			v.intervalDays ?? null,
			null,
			1,
			userId,
			new Date().toISOString(),
		],
	});
	const id = Number(ins.lastInsertRowid);
	const rowRes = await db.execute({ sql: 'SELECT * FROM reminders WHERE id = ?', args: [id] });
	return c.json({ message: 'Reminder created', reminder: shape(rowRes.rows[0], { overdue: false, since: null }) }, 201);
});

// PUT /:id — update a reminder.
reminderRoutes.put('/:id{[0-9]+}', zValidator('json', updateReminderSchema), async (c) => {
	const db = c.get('db');
	const userId = getUserId(c);
	const id = parseInt(c.req.param('id'));
	const rowRes = await db.execute({ sql: 'SELECT * FROM reminders WHERE id = ?', args: [id] });
	const r = rowRes.rows[0] as any;
	if (!r) return c.json({ error: 'Reminder not found' }, 404);
	if (!(await familyAccess(db, Number(r.family_id), userId))) return c.json({ error: 'Access denied' }, 403);

	const v = c.req.valid('json');

	if (v.conditions !== undefined && v.conditions !== null) {
		const custom = await familyOptionValues(db);
		const invalid = validateConditions(v.conditions, custom);
		if (invalid) return c.json({ error: invalid }, 400);
	}

	const updates: string[] = [];
	const params: Array<number | string | null> = [];
	const set = (col: string, val: number | string | null | undefined) => { if (val !== undefined) { updates.push(`${col} = ?`); params.push(val === null ? null : val); } };
	set('kind', v.kind); set('category', v.category); set('match_mode', v.match); set('target_type', v.targetType); set('target_id', v.targetId);
	set('label', v.label); set('hours', v.hours); set('interval_days', v.intervalDays); set('enabled', v.enabled === undefined ? undefined : v.enabled ? 1 : 0);
	if (v.conditions !== undefined) {
		set('conditions', v.conditions === null ? null : JSON.stringify(v.conditions));
		if (v.conditions && v.conditions.length) set('category', v.conditions[0]?.category ?? null);
	}
	if (updates.length === 0) return c.json({ error: 'Nothing to update' }, 400);
	params.push(id);
	await db.execute({ sql: `UPDATE reminders SET ${updates.join(', ')} WHERE id = ?`, args: params });

	const fresh = await db.execute({ sql: 'SELECT * FROM reminders WHERE id = ?', args: [id] });
	return c.json({ message: 'Reminder updated', reminder: shape(fresh.rows[0], await evaluateReminder(db, fresh.rows[0])) });
});

// POST /:id/done — mark an interval reminder as completed.
//
// The completion is a ledger row now, not an overwritten timestamp: who did it,
// when (optionally backdated), and any note are recorded, and an accidental tap
// is undoable via DELETE /reminders/completions/:id. A member-targeted manual
// reminder also writes a routine `events` row (linking it back here via
// event_id) so the completion shows up in that member's ActivityHistory.
//
// The body is parsed by hand rather than zValidator so a bare POST (no body, the
// original caller shape) still works; a supplied body is zod-validated.
reminderRoutes.post('/:id{[0-9]+}/done', async (c) => {
	const db = c.get('db');
	const userId = getUserId(c);
	const id = parseInt(c.req.param('id'));
	const rowRes = await db.execute({ sql: 'SELECT * FROM reminders WHERE id = ?', args: [id] });
	const r = rowRes.rows[0];
	if (!r) return c.json({ error: 'Reminder not found' }, 404);
	if (!(await familyAccess(db, Number((r as any).family_id), userId))) return c.json({ error: 'Access denied' }, 403);

	let v: { completedAt?: string; notes?: string } = {};
	const rawText = await c.req.text().catch(() => '');
	if (rawText.trim()) {
		try {
			const parsed = doneReminderSchema.parse(JSON.parse(rawText));
			v = parsed ?? {};
		} catch {
			return c.json({ error: 'Malformed request body.' }, 400);
		}
	} else {
		const parsed = doneReminderSchema.safeParse({});
		v = parsed.success && parsed.data ? parsed.data : {};
	}

	const familyId = Number((r as any).family_id);
	const completedAt = v.completedAt ?? new Date().toISOString();

	// A completion is always past at write time, matching the event path's skew
	// tolerance, so an honest backdate from a drifting clock is not rejected.
	if (new Date(completedAt).getTime() - Date.now() > RECORD_SKEW_MS) {
		return c.json({ error: 'That time is still in the future.' }, 409);
	}

	const label = snapshotLabel(r);

	// Member-scoped dual write: a routine event appears in the member's history
	// and triggers any linked stock consumption rules, exactly like a logged
	// record. Only when the target resolves to a trackable member the caller may
	// log against; a family-wide rule has nothing to hang an event off.
	let eventId: number | null = null;
	if ((r as any).target_type === 'member' && (r as any).target_id) {
		const scope = await resolveTrackableMember(db, userId, Number((r as any).target_id));
		if (scope) {
			const made = await createEvent(db, userId, {
				memberId: Number((r as any).target_id),
				category: 'routines',
				occurredAt: completedAt,
				title: label,
				notes: v.notes,
				data: { type: 'other' },
			});
			if (made.row) eventId = Number(made.row.id);
		}
	}

	const ins = await db.execute({
		sql: `INSERT INTO reminder_completions
		      (family_id, reminder_id, target_type, target_id, label, completed_at, notes, event_id, completed_by, created_at)
		      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		args: [
			familyId,
			id,
			(r as any).target_type ?? null,
			(r as any).target_id ?? null,
			label,
			completedAt,
			v.notes ?? null,
			eventId,
			userId,
			new Date().toISOString(),
		],
	});
	const completionId = Number(ins.lastInsertRowid);
	await syncLastAt(db, id);

	const fresh = await db.execute({ sql: 'SELECT * FROM reminders WHERE id = ?', args: [id] });
	const completion = await shapeCompletion(db, (await db.execute({
		sql: 'SELECT * FROM reminder_completions WHERE id = ?', args: [completionId],
	})).rows[0]);
	return c.json({
		message: 'Reminder marked done',
		reminder: shape(fresh.rows[0], { overdue: false, since: completion.completedAt ? new Date(completion.completedAt).getTime() : null }),
		completion,
	});
});

// GET /completions — the family's completion history, reverse-chronological.
// Optionally merges medication doses (events with data.type === 'dose') so the
// Completed tab shows both "chores done" and "medications taken" in one ledger.
// Registration order is deliberate: `/completions` must not be swallowed by an
// earlier `/:id` route, and it matches no numeric pattern anyway.
reminderRoutes.get('/completions', async (c) => {
	const db = c.get('db');
	const userId = getUserId(c);
	const famRes = await db.execute({ sql: 'SELECT household_id FROM user_households WHERE user_id = ?', args: [userId] });
	const fam = famRes.rows[0];
	if (!fam) return c.json({ completions: [], items: [], total: 0, hasMore: false });
	const familyId = Number((fam as any).household_id);

	const limit = Math.min(Math.max(Number(c.req.query('limit') ?? '25') || 25, 1), 100);
	const offset = Math.max(Number(c.req.query('offset') ?? '0') || 0, 0);
	const reminderId = c.req.query('reminderId') ? Number(c.req.query('reminderId')) : null;
	const memberId = c.req.query('memberId') ? Number(c.req.query('memberId')) : null;
	// `kind` narrows the unified stream: 'reminders' drops medication doses,
	// 'medications' drops reminder completions, anything else (or absent) is all.
	// The legacy `includeMedications=0` still drops doses when `kind` is not given.
	const kind = c.req.query('kind');
	const includeMedicationsLegacy = c.req.query('includeMedications');
	const includeReminders = kind !== 'medications';
	const includeMedications = kind === 'medications'
		? true
		: kind === 'reminders' ? false
		: (includeMedicationsLegacy === undefined || includeMedicationsLegacy === '' || includeMedicationsLegacy === '1');

	const buildItems = async (): Promise<{ items: any[]; total: number }> => {
		const items: any[] = [];

		if (includeReminders) {
			const where: string[] = ['c.family_id = ?'];
			const args: unknown[] = [familyId];
			if (reminderId) { where.push('c.reminder_id = ?'); args.push(reminderId); }
			if (memberId) { where.push('c.target_id = ?'); args.push(memberId); }
			const whereSql = `WHERE ${where.join(' AND ')}`;
			const rows = (await db.execute({
				sql: `SELECT c.* FROM reminder_completions c ${whereSql}
				      ORDER BY c.completed_at DESC, c.id DESC`,
				args,
			})).rows as any[];
			for (const row of rows) {
				items.push({ kind: 'reminder', ...(await shapeCompletion(db, row)) });
			}
		}

		if (includeMedications) {
			const doseWhere: string[] = ['s.household_id = ?', "e.category = 'medication'", "json_extract(e.data, '$.type') = 'dose'"];
			const doseArgs: unknown[] = [familyId];
			if (memberId) { doseWhere.push('fm.id = ?'); doseArgs.push(memberId); }
			const doseRows = (await db.execute({
				sql: `SELECT e.id, e.subject_id, e.occurred_at, e.title, e.notes, e.data, e.created_by, fm.name AS member_name
				      FROM events e
				      JOIN subjects s ON e.subject_id = s.id
				      JOIN family_members fm ON fm.household_id = s.household_id
				           AND COALESCE(fm.legacy_subject_id, fm.id) = e.subject_id
				      WHERE ${doseWhere.join(' AND ')}
				      ORDER BY e.occurred_at DESC, e.id DESC`,
				args: doseArgs,
			})).rows as any[];
			for (const d of doseRows) {
				const data = typeof d.data === 'string' && d.data ? JSON.parse(d.data) : {};
				let completedByName: string | null = null;
				if (d.created_by) {
					const u = (await db.execute({
						sql: 'SELECT first_name FROM users WHERE id = ? LIMIT 1',
						args: [String(d.created_by)],
					})).rows[0] as { first_name?: string } | undefined;
					completedByName = u?.first_name ?? null;
				}
				items.push({
					kind: 'medication',
					id: Number(d.id),
					medicationId: data.medicationId != null ? Number(data.medicationId) : null,
					label: String(d.title ?? 'Medication'),
					dose: data.dose ?? null,
					completedAt: String(d.occurred_at),
					notes: d.notes ?? null,
					completedBy: d.created_by ?? null,
					completedByName,
					memberName: d.member_name ?? null,
				});
			}
		}

		// One reverse-chronological stream, whichever combination of kinds.
		items.sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt)));
		return { items, total: items.length };
	};

	const { items: allItems, total } = await buildItems();
	const completions = allItems.filter((it) => it.kind === 'reminder');
	// Slice only after the unified sort so `offset`/`limit` page the merged list,
	// and `hasMore`/`total` describe that same merged list honestly.
	const items = allItems.slice(offset, offset + limit);

	return c.json({ completions, items, total, hasMore: offset + limit < total });
});

// PUT /completions/:completionId — edit a completion's time/notes.
reminderRoutes.put('/completions/:completionId{[0-9]+}', zValidator('json', z.object({
	completedAt: z.string().datetime().optional(),
	notes: z.string().max(2000).nullable().optional(),
})), async (c) => {
	const db = c.get('db');
	const userId = getUserId(c);
	const completionId = parseInt(c.req.param('completionId'));
	const rowRes = await db.execute({
		sql: 'SELECT * FROM reminder_completions WHERE id = ?',
		args: [completionId],
	});
	const row = rowRes.rows[0] as any;
	if (!row) return c.json({ error: 'Completion not found' }, 404);
	if (!(await familyAccess(db, Number(row.family_id), userId))) return c.json({ error: 'Access denied' }, 403);

	const v = c.req.valid('json');
	if (v.completedAt && new Date(v.completedAt).getTime() - Date.now() > RECORD_SKEW_MS) {
		return c.json({ error: 'That time is still in the future.' }, 409);
	}

	const updates: string[] = [];
	const params: Array<number | string | null> = [];
	if (v.completedAt !== undefined) { updates.push('completed_at = ?'); params.push(v.completedAt); }
	if (v.notes !== undefined) { updates.push('notes = ?'); params.push(v.notes); }
	if (updates.length) {
		params.push(completionId);
		await db.execute({ sql: `UPDATE reminder_completions SET ${updates.join(', ')} WHERE id = ?`, args: params });
	}

	// Keep the linked event in step, and re-derive the rule's cached last_at so
	// a backdated completion moves the overdue window honestly.
	if (row.event_id) {
		const evUpdates: string[] = [];
		const evParams: Array<number | string | null> = [];
		if (v.completedAt !== undefined) { evUpdates.push('occurred_at = ?'); evParams.push(v.completedAt); }
		if (v.notes !== undefined) { evUpdates.push('notes = ?'); evParams.push(v.notes); }
		if (evUpdates.length) {
			evParams.push(row.event_id);
			await db.execute({ sql: `UPDATE events SET ${evUpdates.join(', ')} WHERE id = ?`, args: evParams });
		}
	}
	if (row.reminder_id) await syncLastAt(db, Number(row.reminder_id));

	const fresh = (await db.execute({
		sql: 'SELECT * FROM reminder_completions WHERE id = ?', args: [completionId],
	})).rows[0];
	return c.json({ message: 'Completion updated', completion: await shapeCompletion(db, fresh) });
});

// DELETE /completions/:completionId — undo a completion.
reminderRoutes.delete('/completions/:completionId{[0-9]+}', async (c) => {
	const db = c.get('db');
	const userId = getUserId(c);
	const completionId = parseInt(c.req.param('completionId'));
	const rowRes = await db.execute({
		sql: 'SELECT * FROM reminder_completions WHERE id = ?',
		args: [completionId],
	});
	const row = rowRes.rows[0] as any;
	if (!row) return c.json({ error: 'Completion not found' }, 404);
	if (!(await familyAccess(db, Number(row.family_id), userId))) return c.json({ error: 'Access denied' }, 403);

	// The linked routine event (and its attachments) is this completion's own
	// record; removing the completion removes it so the member's history does not
	// keep claiming a task that was undone.
	if (row.event_id) {
		await db.execute({ sql: 'DELETE FROM events WHERE id = ?', args: [row.event_id] });
		await removeAttachmentsForRef(db, c.get('familyId'), 'event', Number(row.event_id));
	}
	await db.execute({ sql: 'DELETE FROM reminder_completions WHERE id = ?', args: [completionId] });
	if (row.reminder_id) await syncLastAt(db, Number(row.reminder_id));

	return c.json({ message: 'Completion undone' });
});

// DELETE /:id — remove a reminder.
reminderRoutes.delete('/:id{[0-9]+}', async (c) => {
	const db = c.get('db');
	const userId = getUserId(c);
	const id = parseInt(c.req.param('id'));
	const rowRes = await db.execute({ sql: 'SELECT * FROM reminders WHERE id = ?', args: [id] });
	const r = rowRes.rows[0];
	if (!r) return c.json({ error: 'Reminder not found' }, 404);
	if (!(await familyAccess(db, Number((r as any).family_id), userId))) return c.json({ error: 'Access denied' }, 403);

	await db.execute({ sql: `DELETE FROM reminders WHERE id = ?`, args: [id] });
	return c.json({ message: 'Reminder deleted' });
});

export { reminderRoutes };
