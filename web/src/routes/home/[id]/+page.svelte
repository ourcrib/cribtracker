<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { tokenExpired, currentFamilyId } from '$lib/api/client';
	import { userAPI, familiesAPI } from '$lib/api/family';
	import { homesAPI } from '$lib/api/homes';
	import { inventoryAPI } from '$lib/api/inventory';
	import { authActions } from '$lib/stores/authStore';
	import { notify, fail } from '$lib/stores/feedback';
	import type { ConditionState, HomeCare, InventoryItem, MaintenanceEntry, Schedule } from '$lib/api/types';
	import { homeKpis } from '$lib/assets/view';
	import ScheduleForm from '$lib/components/logging/ScheduleForm.svelte';
	import MaintenanceForm from '$lib/components/logging/MaintenanceForm.svelte';
	import AttachmentGallery from '$lib/components/logging/AttachmentGallery.svelte';
	import HomeForm from '$lib/components/logging/HomeForm.svelte';
	import HomePicture from '$lib/components/HomePicture.svelte';
	import CareNotesCard from '$lib/components/logging/CareNotesCard.svelte';
	import FeedbackToasts from '$lib/components/FeedbackToasts.svelte';

	// The residence care page (#126): a `homes` row treated with the full care
	// loop an asset already has. Nothing here is a checkbox that can drift from
	// the log — "done" is always a maintenance entry.

	let homeId = 0;
	// Used only to satisfy the shared ScheduleForm/MaintenanceForm signature:
	// a home has no asset id, and the components key off `homeId` instead.
	let assetId = 0;
	let care: HomeCare | null = null;
	let inventory: InventoryItem[] = [];
	let loaded = false;
	let error = '';

	let showHomeForm = false;
	let showScheduleForm = false;
	let editingSchedule: Schedule | null = null;
	let showEntryForm = false;
	let entrySchedule: Schedule | null = null;
	let editingEntry: MaintenanceEntry | null = null;
	let entryFormEl: HTMLDivElement | null = null;
	let receiptInputEl: HTMLInputElement | null = null;
	let uploadingReceipt = false;
	let showMeterForm = false;
	let meterKind: 'distance' | 'time' | 'count' = 'distance';
	let meterUnit = 'km';
	let meterLabel = '';
	let readingMeterId: number | null = null;
	let readingValue = '';
	let readingDate = '';
	let skipReasons: Record<number, string> = {};
	let showArchivedSchedules = false;
	let historyQuery = '';
	let showAllEntries = false;

	$: activeSchedules = care?.schedules.filter((s) => s.archivedAt === null) ?? [];
	$: archivedSchedules = care?.schedules.filter((s) => s.archivedAt !== null) ?? [];
	$: dueSchedules = activeSchedules.filter((s) => s.status.state !== 'ok');
	$: seasonal = activeSchedules.filter((s) => s.status.season !== null).map((s) => ({ schedule: s, season: s.status.season! }));

	$: historyTokens = historyQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
	$: historyActive = historyTokens.length > 0;
	$: filteredEntries = historyActive
		? (care?.entries ?? []).filter((entry) => {
			const hay = [entry.task, entry.notes ?? '', entry.performedAt, ...entryAttachments(entry).flatMap((a) => [a.filename ?? '', a.ocrText ?? ''])].join(' ').toLowerCase();
			return historyTokens.every((t) => hay.includes(t));
		})
		: (care?.entries ?? []);
	$: visibleEntries = historyActive || showAllEntries ? filteredEntries : filteredEntries.slice(0, 10);

	function formatMoney(cents: number | null): string {
		if (cents === null || cents === undefined) return '—';
		return new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(cents / 100);
	}
	function formatNumber(value: number): string {
		return new Intl.NumberFormat('en-CA', { maximumFractionDigits: 1 }).format(value);
	}

	function badgeClass(state: ConditionState): string {
		if (state === 'overdue') return 'bg-danger text-danger-text border-danger-line';
		if (state === 'due') return 'bg-accent-soft text-ink border-accent';
		return 'bg-ok text-ok-text border-ok-line';
	}
	function stateLabel(state: ConditionState): string {
		return state === 'overdue' ? 'Overdue' : state === 'due' ? 'Due' : 'OK';
	}

	function conditionLine(schedule: Schedule): string {
		return schedule.conditions.map((condition) => {
			if (condition.kind === 'interval') return condition.unit === 'months' ? `every ${condition.every} month${condition.every === 1 ? '' : 's'}` : `every ${condition.every} day${condition.every === 1 ? '' : 's'}`;
			if (condition.kind === 'meter') {
				const meter = care?.meters.find((m) => m.id === condition.meterId);
				return `every ${formatNumber(condition.every)} ${meter?.unit ?? ''}`.trim();
			}
			return `${condition.start} – ${condition.end}`;
		}).join(schedule.match === 'all' ? ' and ' : ' or ');
	}

	function entryAttachments(entry: MaintenanceEntry) {
		const byId = new Map<number, any>();
		for (const a of care?.attachments.filter((x) => x.refType === 'maintenance' && x.refId === entry.id) ?? []) byId.set(a.id, a);
		for (const a of entry.attachments ?? []) byId.set(a.id, a);
		return [...byId.values()];
	}

	function ocrExcerpt(entry: MaintenanceEntry): string | null {
		if (!historyActive) return null;
		for (const a of entryAttachments(entry)) {
			const text = a.ocrText;
			if (!text) continue;
			const hit = historyTokens.find((t) => text.toLowerCase().includes(t));
			if (hit) {
				const idx = text.toLowerCase().indexOf(hit);
				const start = Math.max(0, idx - 60);
				const end = Math.min(text.length, idx + hit.length + 100);
				return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
			}
		}
		return null;
	}

	async function load() {
		try {
			const res = await homesAPI.care(homeId);
			care = res.data;
			error = '';
			readingDate = res.data.today;
		} catch (e: any) {
			if (e?.response?.status === 401) await goto('/login');
			else if (care) fail(e?.response?.data?.error || 'Could not refresh this home.');
			else error = e?.response?.status === 404 ? 'That home is not here.' : (e?.response?.data?.error || 'Could not load this home.');
		} finally {
			loaded = true;
		}
	}

	function onHomeSaved() {
		showHomeForm = false;
		notify('Home saved.');
		load();
	}

	async function onPictureChosen(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		const familyId = currentFamilyId();
		if (!familyId) return;
		try {
			await familiesAPI.uploadHomePicture(familyId, homeId, file);
			await load();
		} catch (e: any) {
			fail(e?.response?.data?.error || 'Could not upload that photo.');
		}
	}

	function onScheduleSaved() {
		showScheduleForm = false;
		editingSchedule = null;
		notify('Schedule saved.');
		load();
	}
	function onEntrySaved() {
		showEntryForm = false;
		entrySchedule = null;
		editingEntry = null;
		notify('Logged.');
		load();
	}

	async function revealEntryForm() {
		await tick();
		entryFormEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
	}
	function openEntryForm() {
		entrySchedule = null;
		editingEntry = null;
		showEntryForm = true;
		revealEntryForm();
	}
	function logIt(schedule: Schedule) {
		entrySchedule = schedule;
		editingEntry = null;
		showEntryForm = true;
		showScheduleForm = false;
		revealEntryForm();
	}
	function editEntry(entry: MaintenanceEntry) {
		editingEntry = entry;
		entrySchedule = null;
		showEntryForm = true;
		revealEntryForm();
	}

	async function archiveSchedule(schedule: Schedule) {
		try {
			await (await import('$lib/api/assets')).assetsAPI.archiveSchedule(schedule.id);
			notify(`${schedule.task} archived.`);
			await load();
		} catch (e: any) {
			fail(e?.response?.data?.error || 'Could not archive the schedule.');
		}
	}
	async function unarchiveSchedule(schedule: Schedule) {
		try {
			await (await import('$lib/api/assets')).assetsAPI.unarchiveSchedule(schedule.id);
			notify('Schedule restored.');
			await load();
		} catch (e: any) {
			fail(e?.response?.data?.error || 'Could not unarchive the schedule.');
		}
	}
	async function skipSeason(schedule: Schedule) {
		const window = schedule.status.season?.window;
		if (!window) return;
		try {
			await (await import('$lib/api/assets')).assetsAPI.skipSeason(schedule.id, window.start, skipReasons[schedule.id]?.trim() || null);
			skipReasons[schedule.id] = '';
			notify('Marked as not this season.');
			await load();
		} catch (e: any) {
			fail(e?.response?.data?.error || 'Could not skip this season.');
		}
	}

	async function onReceiptQuickUpload(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const rawFiles = Array.from(input.files ?? []);
		input.value = '';
		if (!rawFiles.length) return;
		const files: File[] = [];
		for (const raw of rawFiles) {
			const buf = await raw.arrayBuffer();
			files.push(new File([buf], raw.name || 'receipt.jpg', { type: raw.type || 'image/jpeg' }));
		}
		uploadingReceipt = true;
		try {
			const res = await homesAPI.logMaintenanceFromReceipt(homeId, files);
			await load();
			editingEntry = res.data.entry;
			entrySchedule = null;
			showEntryForm = true;
			notify(`Logged "${res.data.entry.task}" from ${files.length} receipt ${files.length === 1 ? 'file' : 'pages'}.`);
			revealEntryForm();
		} catch (e: any) {
			fail(e?.response?.data?.error || 'Could not read that receipt.');
		} finally {
			uploadingReceipt = false;
		}
	}

	function startAddMeter() {
		meterKind = 'distance';
		meterUnit = 'km';
		meterLabel = '';
		showMeterForm = !showMeterForm;
	}
	async function saveMeter() {
		try {
			await homesAPI.addMeter(homeId, { kind: meterKind, unit: meterUnit.trim(), label: meterLabel.trim() || null });
			notify('Meter added.');
			showMeterForm = false;
			meterLabel = '';
			await load();
		} catch (e: any) {
			fail(e?.response?.data?.error || 'Could not add the meter.');
		}
	}
	async function addReading(meterId: number) {
		const value = Number(readingValue);
		if (!Number.isFinite(value) || value < 0) {
			fail('A reading must be a number.');
			return;
		}
		try {
			await (await import('$lib/api/assets')).assetsAPI.addReading(meterId, { value, recordedAt: readingDate || undefined });
			readingMeterId = null;
			readingValue = '';
			notify('Reading saved.');
			await load();
		} catch (e: any) {
			fail(e?.response?.data?.error || 'Could not save the reading.');
		}
	}

	async function deleteEntry(entry: MaintenanceEntry) {
		if (!window.confirm(`Delete "${entry.task}"? Stock it used goes back.`)) return;
		try {
			await (await import('$lib/api/assets')).assetsAPI.deleteEntry(entry.id);
			notify('Entry deleted.');
			await load();
		} catch (e: any) {
			fail(e?.response?.data?.error || 'Could not delete the entry.');
		}
	}

	onMount(() => {
		const match = /^\/home\/(\d+)/.exec(window.location.pathname);
		homeId = match ? Number(match[1]) : 0;
		if (!homeId) {
			error = 'That home is not here.';
			loaded = true;
			return;
		}
		const token = localStorage.getItem('token');
		if (!token || tokenExpired()) {
			goto('/login');
			return;
		}
		load();
		inventoryAPI.list().then((r) => { inventory = r.data.items ?? []; }).catch(() => {});
	});
</script>

<svelte:head><title>Home · CribTracker</title></svelte:head>

<FeedbackToasts />

<div class="max-w-5xl mx-auto px-4 py-4 md:py-6">
	<button type="button" on:click={() => goto('/home')} class="mb-3 h-9 inline-flex items-center text-ink-soft hover:text-ink text-sm font-semibold">&larr; Household</button>

	{#if loaded && error && !care}
		<div class="bg-surface border border-line-soft rounded-xl p-6 text-center">
			<p class="text-ink font-semibold">{error}</p>
		</div>
	{:else if loaded && care}
		{@const home = care.home}
		{@const kpis = homeKpis(care)}

		<!-- Hero header card -->
		<div class="bg-surface rounded-xl shadow-sm border border-line-soft p-4 md:p-5 mb-4">
			<div class="flex flex-col sm:flex-row sm:items-start gap-4" data-testid="home-detail">
				<div class="shrink-0">
					{#if home.picture}
						<HomePicture familyId={currentFamilyId() ?? ''} {homeId} picture={home.picture} alt={home.name} size="w-20 h-20 sm:w-24 sm:h-24" />
					{:else}
						<div class="w-20 h-20 sm:w-24 sm:h-24 rounded-md border border-dashed border-line flex items-center justify-center text-xs text-ink-soft">No photo</div>
					{/if}
					<label class="mt-2 inline-flex h-9 items-center text-sm underline text-accent cursor-pointer">
						{home.picture ? 'Change photo' : 'Add a photo'}
						<input type="file" accept="image/*" class="sr-only" on:change={onPictureChosen} />
					</label>
				</div>
				<div class="min-w-0 flex-1">
					<h1 class="font-display text-2xl font-semibold text-ink">{home.name}</h1>
					<div class="flex flex-wrap items-center gap-2 mt-2">
						{#if home.isPrimary}<span class="text-xs border border-line-soft rounded-full px-2 py-0.5 text-ink-soft">primary</span>{/if}
						<span class="text-xs border border-line-soft rounded-full px-2 py-0.5 text-ink-soft">{home.kind}</span>
					</div>
					{#if home.address}<p class="text-sm text-ink-soft mt-1">{home.address}</p>{/if}
					{#if home.timezone}<p class="text-xs text-ink-soft mt-1">{home.timezone}</p>{/if}
				</div>
			</div>

			<div class="flex flex-wrap items-center gap-2 mt-4">
				<button type="button" class="h-11 px-4 rounded-md bg-primary text-on-primary text-sm font-semibold inline-flex items-center" on:click={openEntryForm}>+ Log maintenance</button>
				<label class="h-11 px-4 rounded-md border border-line text-ink text-sm font-semibold inline-flex items-center cursor-pointer" data-testid="log-from-receipt-label">
					{uploadingReceipt ? 'Reading receipt…' : '+ Log from receipt'}
					<input type="file" accept="image/*,application/pdf" multiple class="sr-only" disabled={uploadingReceipt} on:change={onReceiptQuickUpload} />
				</label>
				<button type="button" class="h-9 px-3 rounded-md border border-line text-ink-soft hover:text-ink text-sm inline-flex items-center" on:click={() => (showHomeForm = !showHomeForm)}>{showHomeForm ? 'Close' : 'Edit'}</button>
			</div>
		</div>

		{#if showHomeForm}
			<HomeForm familyId={currentFamilyId() ?? ''} editing={home} on:save={onHomeSaved} on:delete={() => goto('/home')} on:cancel={() => (showHomeForm = false)} />
		{/if}

		<!-- Needs attention -->
		{#if dueSchedules.length}
			{@const anyOverdue = dueSchedules.some((s) => s.status.state === 'overdue')}
			<div class="rounded-xl shadow-sm border p-4 mb-6 {anyOverdue ? 'bg-danger border-danger-line' : 'bg-accent-soft border-accent'}" data-testid="home-due">
				<h2 class="font-display font-semibold text-lg {anyOverdue ? 'text-danger-text' : 'text-ink'} mb-3">Needs attention</h2>
				<ul class="grid gap-2">
					{#each dueSchedules as schedule (schedule.id)}
						<li class="flex items-start justify-between gap-3">
							<div class="min-w-0">
								<p class="text-sm font-semibold text-ink">{schedule.task}</p>
								<p class="text-xs text-ink-soft">{schedule.status.conditions.find((c) => c.state === schedule.status.state)?.detail ?? ''}</p>
							</div>
							<button type="button" class="h-9 px-3 rounded-md border border-line bg-surface text-sm text-accent shrink-0" on:click={() => logIt(schedule)}>Log it</button>
						</li>
					{/each}
				</ul>
			</div>
		{/if}

		<!-- At-a-glance summary -->
		<section class="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6" data-testid="home-summary">
			<div class="bg-surface rounded-xl shadow-sm border border-line-soft p-4">
				<p class="text-xs font-semibold text-ink-soft uppercase tracking-wide">Status</p>
				<p class="font-display text-xl font-semibold text-ink mt-1">{kpis.overdueCount > 0 ? `${kpis.overdueCount} overdue` : kpis.dueCount > 0 ? `${kpis.dueCount} due` : 'Up to date'}</p>
				<p class="text-xs text-ink-soft mt-1">{kpis.nextScheduleDetail ?? 'Nothing needs attention'}</p>
			</div>
			<div class="bg-surface rounded-xl shadow-sm border border-line-soft p-4">
				<p class="text-xs font-semibold text-ink-soft uppercase tracking-wide">Assets here</p>
				<p class="font-display text-xl font-semibold text-ink mt-1">{kpis.assetCount} {kpis.assetCount === 1 ? 'asset' : 'assets'}</p>
				<a href={`/assets?homeId=${homeId}`} class="text-xs text-accent mt-1 inline-block hover:underline">View in registry &rarr;</a>
			</div>
			<div class="bg-surface rounded-xl shadow-sm border border-line-soft p-4">
				<p class="text-xs font-semibold text-ink-soft uppercase tracking-wide">Last upkeep</p>
				<p class="font-display text-xl font-semibold text-ink mt-1">{kpis.lastUpkeep ? kpis.lastUpkeep.performedAt : '—'}</p>
				<p class="text-xs text-ink-soft mt-1">{kpis.lastUpkeep ? kpis.lastUpkeep.task : 'Never logged'}</p>
			</div>
			<div class="bg-surface rounded-xl shadow-sm border border-line-soft p-4">
				<p class="text-xs font-semibold text-ink-soft uppercase tracking-wide">Home spend</p>
				<p class="font-display text-xl font-semibold text-ink mt-1">{kpis.spendTotal !== null ? formatMoney(kpis.spendTotal) : '—'}</p>
				<p class="text-xs text-ink-soft mt-1">{kpis.spendCount} {kpis.spendCount === 1 ? 'entry' : 'entries'}</p>
			</div>
		</section>

		<div class="grid gap-6 lg:grid-cols-12 items-start">
			<!-- LEFT / primary column -->
			<div class="lg:col-span-7 space-y-6">
				{#if seasonal.length}
					<section class="bg-surface rounded-xl shadow-sm border border-line-soft p-4">
						<h2 class="font-display font-semibold text-lg text-ink mb-3">This season</h2>
						<ul class="grid gap-3">
							{#each seasonal as { schedule, season } (schedule.id)}
								<li class="bg-surface2 border border-line-soft rounded-lg p-3">
									<div class="flex items-start justify-between gap-3">
										<div>
											<p class="font-semibold text-ink">{schedule.task}</p>
											<p class="text-sm text-ink-soft">{season.window.start} – {season.window.end}</p>
										</div>
										<span class="text-xs font-semibold border rounded-full px-2 py-0.5 shrink-0 {season.satisfied ? 'border-line text-ink-soft' : 'border-accent text-accent'}">
											{season.satisfied ? (season.skipped ? 'Skipped' : 'Done') : season.state === 'open' ? 'Open' : season.state === 'closed' ? 'Missed' : 'Upcoming'}
										</span>
									</div>
									{#if season.satisfied && season.entryAt}
										<p class="text-xs text-ink-soft mt-2">Done {season.entryAt}</p>
									{:else if season.satisfied && season.skipped}
										<p class="text-xs text-ink-soft mt-2">Skipped{season.skipReason ? `: ${season.skipReason}` : ''}</p>
									{:else if season.state !== 'upcoming'}
										<div class="flex flex-wrap gap-2 mt-3 items-end">
											<button type="button" class="h-9 px-3 rounded-md border border-line text-sm text-accent" on:click={() => logIt(schedule)}>Mark done</button>
											<input class="h-9 px-3 border border-line rounded-md bg-page text-ink text-sm" bind:value={skipReasons[schedule.id]} placeholder="Why not this season? (optional)" />
											<button type="button" class="h-9 px-3 rounded-md border border-line text-sm text-ink-soft hover:text-ink" on:click={() => skipSeason(schedule)}>Not this season</button>
										</div>
									{/if}
								</li>
							{/each}
						</ul>
					</section>
				{/if}

				<!-- Schedules -->
				<section class="bg-surface rounded-xl shadow-sm border border-line-soft p-4" data-testid="home-schedules">
					<div class="flex items-center justify-between gap-2 mb-3">
						<h2 class="font-display font-semibold text-lg text-ink">Schedules</h2>
						<button type="button" class="h-9 px-3 rounded-md border border-line text-sm text-ink-soft hover:text-ink" on:click={() => { editingSchedule = null; showScheduleForm = !showScheduleForm; }}>
							{showScheduleForm ? 'Cancel' : '+ Add schedule'}
						</button>
					</div>
					{#if showScheduleForm}
						<div class="mb-3">
							<ScheduleForm {assetId} {homeId} meters={care.meters} editing={editingSchedule} on:save={onScheduleSaved} on:cancel={() => { showScheduleForm = false; editingSchedule = null; }} />
						</div>
					{/if}
					{#if activeSchedules.length === 0}
						<p class="text-sm text-ink-soft">Nothing scheduled yet. Start with the annual water test or a seasonal opening checklist.</p>
					{:else}
						<ul class="grid gap-3">
							{#each activeSchedules as schedule (schedule.id)}
								<li class="bg-surface2 border border-line-soft rounded-lg p-3" data-testid={`schedule-${schedule.id}`}>
									<div class="flex items-start justify-between gap-3">
										<div class="min-w-0">
											<p class="font-semibold text-ink">{schedule.task}</p>
											<p class="text-sm text-ink-soft">{conditionLine(schedule)}</p>
											<p class="text-xs text-ink-soft mt-1">{schedule.status.conditions.find((c) => c.state === schedule.status.state)?.detail ?? ''}</p>
										</div>
										<span class="text-xs font-semibold border rounded-full px-2 py-0.5 shrink-0 {badgeClass(schedule.status.state)}">{stateLabel(schedule.status.state)}</span>
									</div>
									<div class="flex flex-wrap gap-2 mt-3">
										<button type="button" class="h-9 px-3 rounded-md border border-line text-sm text-accent" on:click={() => logIt(schedule)}>Log it</button>
										<button type="button" class="h-9 px-3 rounded-md border border-line text-sm text-ink-soft hover:text-ink" on:click={() => { editingSchedule = schedule; showScheduleForm = true; }}>Edit</button>
										<button type="button" class="h-9 px-3 rounded-md border border-line text-sm text-ink-soft hover:text-ink" on:click={() => archiveSchedule(schedule)}>Archive</button>
									</div>
								</li>
							{/each}
						</ul>
					{/if}
					{#if archivedSchedules.length}
						<button type="button" class="h-9 mt-3 px-3 rounded-md text-sm text-ink-soft hover:text-ink underline" on:click={() => (showArchivedSchedules = !showArchivedSchedules)}>
							{showArchivedSchedules ? 'Hide' : 'Show'} {archivedSchedules.length} archived
						</button>
					{/if}
				</section>

				<!-- History & spend -->
				<section class="bg-surface rounded-xl shadow-sm border border-line-soft p-4" data-testid="home-history">
					<h2 class="font-display font-semibold text-lg text-ink mb-3">History &amp; spend</h2>
					{#if showEntryForm}
						<div bind:this={entryFormEl} class="mb-3">
							{#key editingEntry?.id ?? (entrySchedule?.id ? `sched-${entrySchedule.id}` : 'new')}
								<MaintenanceForm {assetId} {homeId} meters={care.meters} {inventory} schedule={entrySchedule} editing={editingEntry} today={care.today} on:save={onEntrySaved} on:cancel={() => { showEntryForm = false; entrySchedule = null; editingEntry = null; }} />
							{/key}
						</div>
					{/if}
					{#if care.rollup.total !== null}
						<div class="mb-3">
							<p class="text-sm text-ink-soft">Spent <span class="font-semibold text-ink">{formatMoney(care.rollup.total)}</span> across {care.rollup.count} {care.rollup.count === 1 ? 'entry' : 'entries'}</p>
							<div class="flex flex-wrap gap-2 mt-2">
								{#each care.rollup.byYear as year (year.year)}
									<span class="text-xs border border-line-soft rounded-full px-2 py-0.5 text-ink-soft">{year.year} · {formatMoney(year.total)}</span>
								{/each}
							</div>
						</div>
					{/if}
					{#if care.entries.length > 0}
						<input type="search" class="w-full h-9 px-3 mb-3 border border-line rounded-md bg-page text-ink text-sm" placeholder="Filter history & receipt OCR…" bind:value={historyQuery} />
					{/if}
					{#if care.entries.length === 0}
						<p class="text-sm text-ink-soft">No maintenance logged yet.</p>
					{:else if historyActive && filteredEntries.length === 0}
						<p class="text-sm text-ink-soft">No history or receipt text matches "{historyQuery.trim()}".</p>
					{:else}
						<ul class="grid gap-2">
							{#each visibleEntries as entry (entry.id)}
								<li class="bg-surface2 border border-line-soft rounded-lg p-3" data-testid={`entry-${entry.id}`}>
									<div class="flex items-start justify-between gap-3">
										<div class="min-w-0">
											<p class="text-sm font-semibold text-ink">{entry.task}</p>
											<p class="text-xs text-ink-soft">{entry.performedAt}{#if entry.cost !== null} · {formatMoney(entry.cost)}{/if}</p>
											{#if entry.notes}<p class="text-xs text-ink-soft mt-1 whitespace-pre-wrap">{entry.notes}</p>{/if}
											{#if entry.consumedItems.length}
												<p class="text-xs text-ink-soft mt-1">Used {entry.consumedItems.map((item) => `${item.quantity} ${item.unit ?? ''} ${item.name ?? 'item'}`.trim()).join(', ')}</p>
											{/if}
											{#if historyActive}
												{@const excerpt = ocrExcerpt(entry)}
												{#if excerpt}<p class="text-xs text-ink-soft mt-2 bg-page border border-line-soft rounded px-2 py-1.5 whitespace-pre-wrap">Matched in receipt OCR: "{excerpt}"</p>{/if}
											{/if}
											<div class="mt-2">
												<AttachmentGallery refType="maintenance" refId={entry.id} attachments={entry.attachments?.length ? entry.attachments : care.attachments.filter((a) => a.refType === 'maintenance' && a.refId === entry.id)} title="Receipts & photos" accept="image/*,application/pdf" compact on:change={load} />
											</div>
										</div>
										<div class="flex items-center gap-1 shrink-0">
											<button type="button" class="h-9 px-3 rounded-md text-xs text-ink-soft hover:text-ink" on:click={() => editEntry(entry)}>Edit</button>
											<button type="button" class="h-9 px-3 rounded-md text-xs text-ink-soft hover:text-danger-text" on:click={() => deleteEntry(entry)}>Delete</button>
										</div>
									</div>
								</li>
							{/each}
						</ul>
						{#if !historyActive && filteredEntries.length > 10 && !showAllEntries}
							<button type="button" class="h-9 mt-3 px-3 rounded-md border border-line text-sm text-ink-soft hover:text-ink" on:click={() => (showAllEntries = true)}>Show all {filteredEntries.length} entries</button>
						{/if}
					{/if}
				</section>
			</div>

			<!-- RIGHT / reference column -->
			<div class="lg:col-span-5 space-y-6">
				<!-- Details & assets here -->
				<section class="bg-surface rounded-xl shadow-sm border border-line-soft p-4">
					<h2 class="font-display font-semibold text-lg text-ink mb-3">Details &amp; assets here</h2>
					<dl class="grid grid-cols-1 gap-y-2 text-sm mb-3">
						<div class="flex justify-between gap-3"><dt class="text-xs text-ink-soft">Kind</dt><dd class="text-ink">{home.kind}</dd></div>
						{#if home.address}<div class="flex justify-between gap-3"><dt class="text-xs text-ink-soft">Address</dt><dd class="text-ink text-right">{home.address}</dd></div>{/if}
						{#if home.timezone}<div class="flex justify-between gap-3"><dt class="text-xs text-ink-soft">Timezone</dt><dd class="text-ink text-right">{home.timezone}</dd></div>{/if}
					</dl>
					{#if home.notes}
						<p class="text-xs text-ink-soft">Notes</p>
						<p class="text-sm text-ink whitespace-pre-wrap mt-0.5 mb-3">{home.notes}</p>
					{/if}
					{#if care.assets.length === 0}
						<p class="text-sm text-ink-soft">No assets here yet.</p>
					{:else}
						<ul class="grid gap-2">
							{#each care.assets as asset (asset.id)}
								<li class="flex items-center justify-between gap-3 text-sm">
									<a href={`/assets/${asset.id}`} class="text-ink hover:underline">{asset.name}</a>
									<a href={`/assets/${asset.id}`} class="text-xs text-accent hover:underline shrink-0">Care &rarr;</a>
								</li>
							{/each}
						</ul>
					{/if}
					<a href={`/assets?homeId=${homeId}`} class="inline-block mt-3 text-sm text-accent hover:underline">View in registry &rarr;</a>
				</section>

				<!-- Notes -->
				<CareNotesCard {assetId} {homeId} notes={care.notes ?? []} today={care.today} testId="home-notes" />

				<!-- Meters -->
				<section class="bg-surface rounded-xl shadow-sm border border-line-soft p-4" data-testid="home-meters">
					<div class="flex items-center justify-between gap-2 mb-3">
						<h2 class="font-display font-semibold text-lg text-ink">Meters</h2>
						<button type="button" class="h-9 px-3 rounded-md border border-line text-sm text-ink-soft hover:text-ink" on:click={startAddMeter}>{showMeterForm ? 'Cancel' : '+ Add a meter'}</button>
					</div>
					{#if showMeterForm}
						<div class="bg-surface2 border border-line-soft rounded-lg p-3 mb-3 grid gap-2 sm:grid-cols-3">
							<label class="text-sm text-ink-soft">Kind
								<select class="w-full h-9 mt-1 px-3 border border-line rounded-md bg-page text-ink" bind:value={meterKind} on:change={() => (meterUnit = meterKind === 'distance' ? 'km' : meterKind === 'time' ? 'h' : 'cycles')}>
									<option value="distance">Distance</option>
									<option value="time">Hours</option>
									<option value="count">Count</option>
								</select>
							</label>
							<label class="text-sm text-ink-soft">Unit
								{#if meterKind === 'distance'}
									<select class="w-full h-9 mt-1 px-3 border border-line rounded-md bg-page text-ink" bind:value={meterUnit}><option value="km">km</option><option value="mi">mi</option></select>
								{:else if meterKind === 'time'}
									<input class="w-full h-9 mt-1 px-3 border border-line rounded-md bg-page text-ink" value="h" disabled />
								{:else}
									<input class="w-full h-9 mt-1 px-3 border border-line rounded-md bg-page text-ink" bind:value={meterUnit} placeholder="tests" />
								{/if}
							</label>
							<label class="text-sm text-ink-soft">Label
								<input class="w-full h-9 mt-1 px-3 border border-line rounded-md bg-page text-ink" bind:value={meterLabel} placeholder="Water meter" />
							</label>
							<div class="sm:col-span-3 flex justify-end">
								<button type="button" class="h-9 px-4 rounded-md bg-primary text-on-primary text-sm font-semibold" on:click={saveMeter}>Add meter</button>
							</div>
						</div>
					{/if}
					{#if care.meters.length === 0}
						<p class="text-sm text-ink-soft">No meter yet. A water meter or solar export counter belongs here.</p>
					{:else}
						<ul class="grid gap-3">
							{#each care.meters as meter (meter.id)}
								<li class="bg-surface2 border border-line-soft rounded-lg p-3" data-testid={`meter-${meter.id}`}>
									<div class="flex items-start justify-between gap-3">
										<div class="min-w-0">
											<p class="font-semibold text-ink">{meter.label || (meter.kind === 'distance' ? 'Odometer' : meter.kind === 'time' ? 'Run hours' : 'Counter')}</p>
											<p class="text-sm text-ink-soft mt-1">{meter.lastReading ? `Last read ${formatNumber(meter.lastReading.value)} ${meter.unit} on ${meter.lastReading.recordedAt}` : 'No readings yet'}</p>
											{#if meter.estimate?.estimated}<p class="text-xs text-ink-soft mt-1">≈ {formatNumber(meter.estimate.value)} {meter.unit} today (estimated)</p>{/if}
										</div>
										<button type="button" class="h-9 px-3 rounded-md border border-line text-sm text-accent shrink-0" on:click={() => { readingMeterId = readingMeterId === meter.id ? null : meter.id; readingValue = ''; }}>{readingMeterId === meter.id ? 'Cancel' : 'Add reading'}</button>
									</div>
									{#if readingMeterId === meter.id}
										<div class="flex flex-wrap gap-2 mt-3 items-end">
											<label class="text-sm text-ink-soft flex-1 min-w-[8rem]">Reading ({meter.unit})
												<input class="w-full h-9 mt-1 px-3 border border-line rounded-md bg-page text-ink" bind:value={readingValue} inputmode="decimal" />
											</label>
											<label class="text-sm text-ink-soft">Date
												<input type="date" class="w-full h-9 mt-1 px-3 border border-line rounded-md bg-page text-ink" bind:value={readingDate} />
											</label>
											<button type="button" class="h-9 px-4 rounded-md bg-primary text-on-primary text-sm font-semibold" on:click={() => addReading(meter.id)}>Save</button>
										</div>
									{/if}
								</li>
							{/each}
						</ul>
					{/if}
				</section>

				<!-- Documents & reports -->
				<section class="space-y-3" data-testid="home-documents">
					<h2 class="font-display font-semibold text-lg text-ink">Documents &amp; reports</h2>
					<AttachmentGallery refType="home" refId={homeId} attachments={care.attachments.filter((a) => a.refType === 'home' && a.id !== home.picture)} title="Files" accept="image/*,application/pdf" on:change={load} />
				</section>
			</div>
		</div>
	{/if}
</div>