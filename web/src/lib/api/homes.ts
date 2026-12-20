// src/lib/api/homes.ts — the residence care loop (issue #126): a `homes` row
// treated with the full care surface an asset already has. Mirrors assets.ts
// but points every read/write at `/api/v1/homes/:id/…`.
import api from './client';
import type {
	CareNote, HomeCare, MaintenanceEntry, Meter, ReceiptHints, ReceiptOcrPreviewPage, Schedule, ScheduleCondition,
} from './types';

export const homesAPI = {
	/** Everything one home's page needs, in one round trip. */
	care: (homeId: number) => api.get<HomeCare>(`/homes/${homeId}/care`),

	meters: (homeId: number) => api.get<{ meters: Meter[] }>(`/homes/${homeId}/meters`),
	addMeter: (homeId: number, data: { kind: 'distance' | 'time' | 'count'; unit: string; label?: string | null }) =>
		api.post<{ meter: Meter }>(`/homes/${homeId}/meters`, data),

	schedules: (homeId: number) => api.get<{ schedules: Schedule[] }>(`/homes/${homeId}/schedules`),
	createSchedule: (homeId: number, data: {
		task: string;
		conditions: ScheduleCondition[];
		match?: 'any' | 'all';
		leadDays?: number;
	}) => api.post<{ schedule: Schedule }>(`/homes/${homeId}/schedules`, data),

	maintenance: (homeId: number) => api.get<{ entries: MaintenanceEntry[]; rollup: unknown }>(`/homes/${homeId}/maintenance`),
	logMaintenance: (homeId: number, data: {
		scheduleId?: number | null;
		task: string;
		performedAt: string;
		cost?: number | null;
		notes?: string | null;
		meterReadings?: { meterId: number; value: number }[];
		consumedItems?: { itemId: number; quantity: number }[];
	}) => api.post<{ entry: MaintenanceEntry }>(`/homes/${homeId}/maintenance`, data),

	logMaintenanceFromReceipt: (homeId: number, files: File[]) => {
		const form = new FormData();
		for (const file of files) form.append('files', file);
		return api.post<{ entry: MaintenanceEntry; hints: ReceiptHints }>(
			`/homes/${homeId}/maintenance/from-receipt`,
			form,
			{ headers: { 'Content-Type': undefined }, timeout: 60000 },
		);
	},
	previewMaintenanceReceipt: (homeId: number, files: File[]) => {
		const form = new FormData();
		for (const file of files) form.append('files', file);
		return api.post<{ hints: ReceiptHints; pages: ReceiptOcrPreviewPage[] }>(
			`/homes/${homeId}/maintenance/ocr-preview`,
			form,
			{ headers: { 'Content-Type': undefined }, timeout: 60000 },
		);
	},

	notes: (homeId: number) => api.get<{ notes: CareNote[] }>(`/homes/${homeId}/notes`),
	addNote: (homeId: number, data: { body: string; notedAt?: string }) =>
		api.post<{ note: CareNote }>(`/homes/${homeId}/notes`, data),
};