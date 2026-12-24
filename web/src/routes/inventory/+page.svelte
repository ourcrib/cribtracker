<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { tokenExpired } from '$lib/api/client';
	import { familiesAPI } from '$lib/api/family';
	import { inventoryAPI } from '$lib/api/inventory';
	import type { CheckinResponse, InventoryAlert, InventoryItem } from '$lib/api/types';
	import { familySettingsStore } from '$lib/stores/familySettings';
	import { isSnoozed, shouldAutoOpen, snooze } from '$lib/inventory/checkin';
	import { anyRunningTimer, fetchCheckinAfterOutbox } from '$lib/inventory/checkinLifecycle';
	import FeedbackToasts from '$lib/components/FeedbackToasts.svelte';
	import InventoryStats from '$lib/components/logging/InventoryStats.svelte';
	import InventoryPanel from '$lib/components/logging/InventoryPanel.svelte';
	import StockCheckinSheet from '$lib/components/StockCheckinSheet.svelte';
	import StockCheckinBanner from '$lib/components/StockCheckinBanner.svelte';

	// Inventory is its own surface: the dashboard shows a glance and Settings
	// holds the configuration, so the editing UI needs somewhere to live that is
	// neither of those.

	let notice = '';
	let error = '';
	let members: { id: number; name: string; trackable?: boolean }[] = [];
	let loaded = false;
	let activeFamilyId: string | null = null;
	// Alerts belong here as much as on the dashboard: this is the page where you
	// would come to act on one, so it should not be somewhere else entirely.
	let alerts: InventoryAlert[] = [];
	let items: InventoryItem[] = [];
	let activeFilter = 'all';
	let panelKey = 0;

	let checkin: CheckinResponse | null = null;
	let checkinOpen = false;
	let checkinAutoOpened = false;
	let checkinSnoozed = false;

	async function loadAlerts() {
		try {
			const res = await inventoryAPI.list();
			alerts = res.data.alerts ?? [];
			items = res.data.items ?? [];
		} catch {
			alerts = [];
			items = [];
		}
	}

	async function loadCheckin(allowAutoOpen = true) {
		const data = await fetchCheckinAfterOutbox();
		applyCheckin(data, allowAutoOpen);
	}

	function applyCheckin(data: CheckinResponse | null, allowAutoOpen = true) {
		checkin = data;
		if (!data || !data.enabled) {
			checkinOpen = false;
			checkinAutoOpened = false;
			checkinSnoozed = false;
			return;
		}
		const familyId = activeFamilyId ?? '';
		const snoozed = familyId ? isSnoozed(sessionStorage, familyId, data.forDate) : false;
		checkinSnoozed = snoozed;
		const memberIds = members.map((m) => Number(m.id)).filter((id) => Number.isFinite(id));
		const timerRunning = anyRunningTimer(memberIds, Date.now());
		const auto = allowAutoOpen && shouldAutoOpen({
			enabled: data.enabled,
			due: data.due,
			completedToday: data.completedToday,
			snoozed,
			sheetOpen: checkinOpen,
			timers: timerRunning ? [{ running: true }] : [],
			hasContent: (data.prompts?.length ?? 0) + (data.standaloneItems?.length ?? 0) > 0,
		});
		if (auto) {
			checkinAutoOpened = true;
			checkinOpen = true;
		} else {
			checkinAutoOpened = false;
			if (data.completedToday || !data.due) checkinOpen = false;
		}
	}

	function onCheckinClosed() {
		if (activeFamilyId && checkin) {
			snooze(sessionStorage, activeFamilyId, checkin.forDate);
			checkinSnoozed = true;
		}
		checkinAutoOpened = false;
	}

	async function onCheckinSubmitted() {
		checkinOpen = false;
		checkinAutoOpened = false;
		if (checkin) checkin = { ...checkin, completedToday: true };
		await loadAlerts();
		panelKey += 1;
		await loadCheckin(false);
	}

	async function load() {
		try {
			const token = localStorage.getItem('token');
			if (!token || tokenExpired()) {
				await goto('/login');
				return;
			}
			const res = await familiesAPI.list();
			const families = res.data.families ?? [];
			const familyId = localStorage.getItem('cribtracker.defaultFamily') ?? families[0]?.familyId;
			if (!familyId) { loaded = true; return; }
			activeFamilyId = familyId;
			try {
				const settingsRes = await familiesAPI.getSettings(familyId);
				familySettingsStore.set(settingsRes.data.settings ?? null);
			} catch {
				/* inventory still works without settings */
			}
			const membersRes = await familiesAPI.members(familyId);
			members = (membersRes.data.members ?? []).map((m: any) => ({ id: Number(m.id), name: m.name, trackable: m.trackable !== false }));
			await loadAlerts();
		} catch (e: any) {
			if (e?.response?.status === 401) await goto('/login');
			else error = e?.response?.data?.error || 'Could not load your family.';
		} finally {
			loaded = true;
		}
		if (activeFamilyId) await loadCheckin();
	}

	onMount(load);
</script>

<svelte:head><title>Inventory · CribTracker</title></svelte:head>

<FeedbackToasts />

<div class="max-w-4xl mx-auto px-4 py-4 md:py-6">
	{#if loaded && checkin && checkin.enabled && checkin.due && !checkin.completedToday && (checkinSnoozed || !checkinAutoOpened)}
		<StockCheckinBanner
			window={checkin.window}
			forDate={checkin.forDate}
			promptCount={(checkin.prompts?.length ?? 0) + (checkin.standaloneItems?.length ?? 0)}
			on:open={() => (checkinOpen = true)}
		/>
	{/if}

	<div class="flex flex-wrap items-baseline justify-between gap-3 mb-4">
		<div>
			<h1 class="text-2xl font-display font-semibold text-ink">Inventory</h1>
			<p class="text-sm text-ink-soft mt-1">
				What you have on hand, what it is used up by, and when you will run out.
			</p>
		</div>
		<div class="flex items-center gap-3">
			<a href="/reports" class="text-sm font-semibold text-link hover:underline">Usage reports &rarr;</a>
			<a href="/notifications" class="text-sm font-semibold text-link hover:underline">Notification rules &rarr;</a>
			<a href="/settings?tab=family#daily-stock-checkin" class="text-sm font-semibold text-link hover:underline">Daily stock check-in &rarr;</a>
		</div>
	</div>

	{#if notice}<p class="text-sm text-ink-soft mb-3" role="status">{notice}</p>{/if}
	{#if error}<p class="text-sm text-danger-text mb-3">{error}</p>{/if}

	{#if loaded}
		{#if alerts.length > 0}
			<div class="bg-surface border border-line-soft rounded-lg px-4 py-3 mb-4" role="status" data-testid="page-alerts">
				<p class="text-sm font-semibold text-ink mb-1">Needs attention</p>
				<ul class="text-xs text-ink-soft">
					{#each alerts as alert (alert.ruleId + '-' + alert.itemId)}
						<li>{alert.itemName} — {alert.message}</li>
					{/each}
				</ul>
			</div>
		{/if}

		<InventoryStats {items} {alerts} bind:activeFilter />

		{#key panelKey}
			<InventoryPanel {members} bind:activeFilter on:refresh={() => { notice = ''; loadAlerts(); }} />
		{/key}
	{/if}
</div>

<StockCheckinSheet
	{checkin}
	bind:open={checkinOpen}
	on:close={onCheckinClosed}
	on:submitted={onCheckinSubmitted}
/>
