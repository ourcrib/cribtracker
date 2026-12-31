// src/lib/api/notifications.ts — the notification sweep's status/summary and
// the inactivity/interval reminders it fires for.
import api from './client';
import type {
	NotifySchedule,
	NotifySummary,
	Reminder,
	ReminderCatalogCategory,
	ReminderCompletion,
	CompletionItem,
	ReminderCondition,
	ReminderMatch,
} from './types';

export const notificationsAPI = {
  status: () => api.get<NotifySchedule>('/notifications/status'),
  summary: () => api.get<NotifySummary>('/notifications/summary'),
};

export const remindersAPI = {
  list: () => api.get<{ reminders: Reminder[] }>('/reminders'),
  catalog: () => api.get<{ categories: ReminderCatalogCategory[] }>('/reminders/catalog'),
  create: (data: { kind: 'inactivity' | 'interval'; category?: string; conditions?: ReminderCondition[]; match?: ReminderMatch; targetType?: 'member' | 'home'; targetId?: number; label?: string; hours?: number; intervalDays?: number }) =>
    api.post('/reminders', data),
  update: (id: number, data: Partial<{ kind: 'inactivity' | 'interval'; category?: string | null; conditions?: ReminderCondition[] | null; match?: ReminderMatch; targetType?: 'member' | 'home'; targetId?: number | null; label?: string | null; hours?: number | null; intervalDays?: number | null; enabled?: boolean }>) =>
    api.put(`/reminders/${id}`, data),
  done: (id: number, body?: { completedAt?: string; notes?: string }) =>
    api.post(`/reminders/${id}/done`, body ?? {}),
  completions: (params?: { limit?: number; offset?: number; reminderId?: number; memberId?: number; includeMedications?: boolean; kind?: 'all' | 'reminders' | 'medications' }) =>
    api.get<{ completions: ReminderCompletion[]; items: CompletionItem[]; total: number; hasMore: boolean }>('/reminders/completions', { params }),
  updateCompletion: (id: number, data: { completedAt?: string; notes?: string | null }) =>
    api.put(`/reminders/completions/${id}`, data),
  deleteCompletion: (id: number) => api.delete(`/reminders/completions/${id}`),
  remove: (id: number) => api.delete(`/reminders/${id}`),
};
