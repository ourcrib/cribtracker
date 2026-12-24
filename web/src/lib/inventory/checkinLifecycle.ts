// src/lib/inventory/checkinLifecycle.ts — the shared page glue for the daily
// stock check-in (#137): settle the offline outbox first, then ask the API what
// is due, and check the device's active timers before auto-opening anything.
import { inventoryAPI } from '$lib/api/inventory';
import type { CheckinResponse } from '$lib/api/types';
import { flushOutbox, SENDERS } from '$lib/logging/outbox';
import { storedTimers } from '$lib/logging/timers';
import { hasRunningTimer } from './checkin';

/**
 * Flush queued offline feeding/sleep records BEFORE reading the check-in, so
 * a record logged offline earlier is counted instead of looking missed.
 */
export async function fetchCheckinAfterOutbox(): Promise<CheckinResponse | null> {
	try {
		await flushOutbox(SENDERS);
	} catch {
		/* storage unavailable or no outbox — still ask the API */
	}
	try {
		const res = await inventoryAPI.checkin();
		return res.data ?? null;
	} catch {
		return null;
	}
}

/** True when any of the given members has a timer actively running on this device. */
export function anyRunningTimer(memberIds: Array<number | null>, now: number): boolean {
	if (typeof localStorage === 'undefined') return false;
	const ids: Array<number | null> = memberIds.length > 0 ? memberIds : [null];
	return ids.some((id) => {
		try {
			return hasRunningTimer(storedTimers(localStorage, id, now));
		} catch {
			return false;
		}
	});
}
