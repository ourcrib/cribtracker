// api/src/inventory-checkin.ts
//
// Pure helpers behind the daily stock check-in (issue #137).
//
// A check-in asks "what did we use since the last check?" over a family-local
// calendar day. The route only needs two things from the clock: the local
// date string an instant falls on (already in timezone.ts) and the UTC instant
// that local midnight — and local noon, for a backdated ledger stamp — falls
// on. Keeping the arithmetic here makes it unit-testable without spinning up
// an encrypted family database.

import { effectiveTimezone, zonedDate } from './timezone';

function dateParts(dateStr: string): [number, number, number] {
	const [year, month, day] = dateStr.split('-');
	return [Number(year ?? 0), Number(month ?? 1), Number(day ?? 1)];
}

/** Shift a YYYY-MM-DD calendar date by whole days, with no timezone involved. */
export function shiftLocalDate(dateStr: string, deltaDays: number): string {
	const [year, month, day] = dateParts(dateStr);
	const ms = Date.UTC(year, month - 1, day + deltaDays);
	return new Date(ms).toISOString().slice(0, 10);
}

/**
 * The UTC millisecond instant at which `dateStr` begins in `timeZone`.
 *
 * Starts from UTC midnight of the date and corrects against the wall clock
 * `Intl` reports at that instant, twice, so DST offsets and half-hour zones
 * settle without a hand-maintained offset table.
 */
export function localDayStartMs(dateStr: string, timeZone: string): number {
	const tz = effectiveTimezone(timeZone);
	const [year, month, day] = dateParts(dateStr);
	const wanted = Date.UTC(year, month - 1, day, 0, 0, 0);
	const formatter = new Intl.DateTimeFormat('en-US', {
		timeZone: tz,
		hour12: false,
		year: 'numeric', month: '2-digit', day: '2-digit',
		hour: '2-digit', minute: '2-digit', second: '2-digit',
	});
	let guess = wanted;
	for (let pass = 0; pass < 2; pass++) {
		const parts = formatter.formatToParts(new Date(guess));
		const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
		const asUtc = Date.UTC(
			get('year'), get('month') - 1, get('day'),
			get('hour') % 24, get('minute'), get('second'),
		);
		const diff = wanted - asUtc;
		if (diff === 0) break;
		guess += diff;
	}
	return guess;
}

/** An ISO instant at local noon on `dateStr`, safely inside that local day. */
export function localNoonIso(dateStr: string, timeZone: string): string {
	return new Date(localDayStartMs(dateStr, timeZone) + 12 * 60 * 60 * 1000).toISOString();
}

/**
 * Group rows by the family-local calendar day of the instant `timeOf` reads.
 *
 * The keys are YYYY-MM-DD strings, so callers ask for a day (or average a
 * window of them) without re-parsing timestamps.
 */
export function localDayCounts(
	rows: any[],
	timeOf: (r: any) => unknown,
	timeZone: string,
): Map<string, number> {
	const tz = effectiveTimezone(timeZone);
	const counts = new Map<string, number>();
	for (const row of rows ?? []) {
		const raw = timeOf(row);
		let ms: number;
		if (raw instanceof Date) ms = raw.getTime();
		else if (typeof raw === 'number') ms = raw;
		else ms = new Date(String(raw ?? '')).getTime();
		if (!Number.isFinite(ms)) continue;
		const key = zonedDate(ms, tz);
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	return counts;
}
