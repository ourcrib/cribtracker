import { feedingAPI } from '$lib/api/records';

/** Newest feedings (all types) for a member, straight from the server. */
export async function loadRecentFeedings(memberId: number, limit = 80): Promise<any[]> {
	try {
		const res = await feedingAPI.getPage(memberId, { limit });
		return res.data.feedings ?? [];
	} catch {
		return [];
	}
}

export function apiError(err: any, fallback: string): string {
	const data = err?.response?.data;
	const responseError = data?.error;
	if (typeof responseError === 'string' && responseError) return responseError;
	// Hono's zod validator returns the ZodError object rather than a flat string.
	// Surface its first actionable issue instead of rendering [object Object].
	return responseError?.issues?.[0]?.message || data?.issues?.[0]?.message || fallback;
}
