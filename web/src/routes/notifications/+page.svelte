<script lang="ts">
	import { onMount } from 'svelte';
	import { goto, afterNavigate } from '$app/navigation';
	import { inventoryAPI } from '$lib/api/inventory';
	import { notificationsAPI, remindersAPI } from '$lib/api/notifications';
	import { medicationAPI } from '$lib/api/records';
	import { familiesAPI } from '$lib/api/family';
	import type { CompletionItem, InventoryAlert, Medication, NotifySchedule, Reminder } from '$lib/api/types';
	import { CATEGORIES, reminderNoun, reminderPhrase } from '$lib/shared';
	import { zonedOptions } from '$lib/logging/format';
	import ActivityRules from '$lib/components/logging/ActivityRules.svelte';
	import InventoryRules from '$lib/components/logging/InventoryRules.svelte';
	import LogDrawer from '$lib/components/logging/LogDrawer.svelte';
	import LogSheet from '$lib/components/LogSheet.svelte';
	import FeedbackToasts from '$lib/components/FeedbackToasts.svelte';
	import { notify, fail, dismissFeedback } from '$lib/stores/feedback';
	import { refreshNotificationCount } from '$lib/stores/notificationCount';

	type Tab = 'active' | 'completed' | 'rules';

	let loaded = false;
	let error = '';
	let inventoryAlerts: InventoryAlert[] = [];
	let activity: Reminder[] = [];
	let dueMedications: Medication[] = [];
	let takingId: number | null = null;
	let sending = false;
	let schedule: NotifySchedule | null = null;

	// The Active segment's "Recently completed" strip (unfiltered, top 5).
	let recentCompletions: CompletionItem[] = [];

	// The Completed segment's filtered, paginated history.
	let historyItems: CompletionItem[] = [];
	let completionTotal = 0;
	let completionLimit = 25;
	let completionOffset = 0;
	let completionHasMore = false;
	let kindFilter: 'all' | 'reminders' | 'medications' = 'all';
	let memberFilter: number | null = null;
	let members: { id: number; name: string; trackable: boolean }[] = [];
	let familyId: string | null = null;

	// Which segment is showing; mirrors `?tab=` so deep links land on a segment.
	let tab: Tab = 'active';
	const TAB_LIST: Tab[] = ['active', 'completed', 'rules'];

	// The in-place LogDrawer for condition-backed reminders.
	let logOpen = false;
	let logKind = 'routines';
	let logMemberId: number | null = null;

	// The LogSheet used to backdate/annotate a manual reminder completion or edit
	// an existing completion, and to backdate a medication dose.
	let manualOpen = false;
	let manualTitle = '';
	let manualCompletedAt = '';
	let manualNotes = '';
	let manualTarget: { reminderId: number } | { completionId: number } | { medication: Medication } | null = null;
	let manualBusy = false;

	$: firingActivity = activity.filter((r) => r.enabled && r.overdue);
	$: firingCount = firingActivity.length + dueMedications.length + inventoryAlerts.length;
	$: allQuiet = firingActivity.length === 0 && inventoryAlerts.length === 0 && dueMedications.length === 0;

	// The category a condition-backed reminder should be logged against, mapping
	// the evaluator's `breast_or_pump` alias onto a real log category.
	function logCategoryFor(conditionCategory: string | null | undefined): string {
		if (conditionCategory === 'breast_or_pump') return 'feeds';
		if (conditionCategory && CATEGORIES.some((c) => c.id === conditionCategory)) return conditionCategory;
		return 'routines';
	}

	function categoryLabel(id: string | null | undefined): string {
		if (id === 'breast_or_pump') return 'feed';
		return (CATEGORIES.find((c) => c.id === id)?.label ?? id ?? 'activity').toLowerCase();
	}

	async function load() {
		try {
			const [alerts, rem, status, meds, comps] = await Promise.all([
				inventoryAPI.list(),
				remindersAPI.list(),
				notificationsAPI.status(),
				medicationAPI.due(),
				remindersAPI.completions({ limit: 5, kind: 'all' }),
			]);
			inventoryAlerts = alerts.data.alerts ?? [];
			activity = rem.data.reminders ?? [];
			dueMedications = meds.data.medications ?? [];
			schedule = status.data;
			recentCompletions = comps.data.items ?? [];
			await refreshNotificationCount();
		} catch (e: any) {
			if (e?.response?.status === 401) { await goto('/login'); return; }
			error = e?.response?.data?.error || 'Could not load notifications.';
		} finally {
			loaded = true;
		}
	}

	async function refresh() {
		await load();
	}

	async function loadCompletions(reset = false) {
		if (reset) { completionOffset = 0; historyItems = []; }
		try {
			const res = await remindersAPI.completions({
				limit: completionLimit,
				offset: completionOffset,
				memberId: memberFilter ?? undefined,
				kind: kindFilter,
			});
			const fresh = res.data.items ?? [];
			historyItems = reset ? fresh : [...historyItems, ...fresh];
			completionTotal = Number(res.data.total ?? 0);
			completionHasMore = Boolean(res.data.hasMore);
		} catch (e: any) {
			error = e?.response?.data?.error || 'Could not load completion history.';
		}
	}

	async function loadMembers() {
		try {
			const famRes = await familiesAPI.list();
			const families = famRes.data.families ?? [];
			const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('cribtracker.defaultFamily') : null;
			const active = families.find((f: any) => f.familyId === saved) ?? families[0];
			if (active) {
				familyId = active.familyId;
				const m = await familiesAPI.members(active.familyId);
				members = (m.data.members ?? []).map((x: any) => ({
					id: Number(x.id),
					name: x.name,
					trackable: Boolean(x.trackable),
				}));
			}
		} catch { members = []; }
	}

	/** The member a family-wide condition rule should log against: the starred
	 * member, falling back to the first trackable one, so LogDrawer never opens
	 * to the "Choose a family member first." dead end. */
	function defaultLogMemberId(): number | null {
		let starred: number | null = null;
		try {
			const raw = localStorage.getItem(`cribtracker.starred.${familyId ?? 'none'}`);
			starred = raw ? Number(raw) : null;
		} catch { starred = null; }
		const pick = (id: number | null) => members.find((m) => m.id === id) ?? null;
		const chosen = pick(starred) ?? members.find((m) => m.trackable) ?? members[0];
		return chosen ? chosen.id : null;
	}

	function setTab(next: Tab) {
		tab = next;
		if (next === 'completed') void loadCompletions(true);
		// Keep the URL shareable without a full navigation.
		const url = new URL(window.location.href);
		if (next === 'active') url.searchParams.delete('tab');
		else url.searchParams.set('tab', next);
		window.history.replaceState({}, '', url.toString());
	}

	// ── Active: complete / log actions ────────────────────────────────────────

	async function markDone(r: Reminder) {
		try {
			await remindersAPI.done(r.id);
			notify(`${r.label || r.category} marked done`);
			await load();
		} catch (e: any) {
			fail(e?.response?.data?.error || 'Could not mark that done.');
		}
	}

	function openManualForReminder(r: Reminder) {
		manualTitle = `Complete: ${r.label || r.category}`;
		manualCompletedAt = nowLocalInput();
		manualNotes = '';
		manualTarget = { reminderId: r.id };
		manualOpen = true;
	}

	function openManualForCompletion(item: CompletionItem) {
		if (item.kind !== 'reminder') return;
		manualTitle = `Complete: ${item.label}`;
		manualCompletedAt = toLocalInput(item.completedAt);
		manualNotes = item.notes ?? '';
		manualTarget = { completionId: item.id };
		manualOpen = true;
	}

	function openLogForReminder(r: Reminder) {
		const cond = r.conditions[0]?.category;
		logKind = logCategoryFor(cond);
		logMemberId = r.targetId ?? defaultLogMemberId();
		logOpen = true;
	}

	function openDoseDetails(med: Medication) {
		manualTitle = `Mark taken: ${med.name}`;
		manualCompletedAt = nowLocalInput();
		manualNotes = '';
		manualTarget = { medication: med };
		manualOpen = true;
	}

	async function submitManual() {
		if (!manualTarget) return;
		manualBusy = true;
		try {
			const occurredAt = manualCompletedAt ? new Date(manualCompletedAt).toISOString() : undefined;
			const notes = manualNotes.trim() || undefined;
			if ('reminderId' in manualTarget) {
				await remindersAPI.done(manualTarget.reminderId, { completedAt: occurredAt, notes });
				notify('Reminder marked done');
			} else if ('completionId' in manualTarget) {
				await remindersAPI.updateCompletion(manualTarget.completionId, { completedAt: occurredAt, notes });
				notify('Completion updated');
				await loadCompletions(true);
			} else if ('medication' in manualTarget) {
				const med = manualTarget.medication;
				await medicationAPI.dose(med.id, occurredAt, notes);
				notify(`${med.name} taken.`);
			}
			manualOpen = false;
			manualTarget = null;
			await load();
		} catch (e: any) {
			fail(e?.response?.data?.error || 'Could not save.');
		} finally {
			manualBusy = false;
		}
	}

	function undoCompletion(item: CompletionItem) {
		if (item.kind !== 'reminder') return;
		void (async () => {
			try {
				await remindersAPI.deleteCompletion(item.id);
				notify('Completion undone');
				await load();
				if (tab === 'completed') await loadCompletions(true);
			} catch (e: any) {
				fail(e?.response?.data?.error || 'Could not undo that completion.');
			}
		})();
	}

	async function takeDose(med: Medication) {
		takingId = med.id;
		try {
			await medicationAPI.dose(med.id);
			notify(`${med.name} taken.`);
			await load();
		} catch (e: any) {
			fail(e?.response?.data?.error || 'Could not record the dose.');
		} finally {
			takingId = null;
		}
	}

	// ── descriptions ──────────────────────────────────────────────────────────

	function describe(r: Reminder): string {
		if (r.kind === 'inactivity') {
			const what = r.conditions?.length ? reminderPhrase(r.conditions, r.match) : reminderNoun(r.category);
			return `No ${what} in ${r.hours}h`;
		}
		if (r.conditions?.length) return `No ${reminderPhrase(r.conditions, r.match)} in ${r.intervalDays}d`;
		return `${r.label || r.category} — every ${r.intervalDays}d`;
	}

	function sinceLabel(r: Reminder): string {
		if (!r.since) return 'never done';
		return `last ${new Date(r.since).toLocaleString(undefined, zonedOptions())}`;
	}

	function dueLabel(med: Medication): string {
		const dose = med.dose ? ` · ${med.dose}` : '';
		if (!med.lastDoseAt) return `not taken yet`;
		const when = new Date(med.nextDueAt ?? med.lastDoseAt).toLocaleString(undefined, zonedOptions());
		return `due since ${when}`;
	}

	function relTime(iso: string): string {
		const ms = Date.now() - new Date(iso).getTime();
		const mins = Math.floor(ms / 60000);
		if (mins < 1) return 'just now';
		if (mins < 60) return `${mins}m ago`;
		const hrs = Math.floor(mins / 60);
		if (hrs < 24) return `${hrs}h ago`;
		const days = Math.floor(hrs / 24);
		return `${days}d ago`;
	}

	function whenLabel(iso: string): string {
		return new Date(iso).toLocaleString(undefined, zonedOptions());
	}

	function kindContext(it: CompletionItem): string {
		if (it.kind === 'medication') return 'Medication';
		return it.memberName ? `· ${it.memberName}` : '· Family-wide';
	}

	function memberNameFor(id: number): string {
		return members.find((m) => m.id === id)?.name ?? 'one person';
	}

	async function sendEmail() {
		sending = true;
		try {
			const res = await inventoryAPI.notify();
			notify(res.data.message);
			await load();
		} catch (e: any) {
			fail(e?.response?.data?.error || 'Could not send.');
		} finally {
			sending = false;
		}
	}

	function onLogged(e: CustomEvent<{ message: string }>) {
		notify(e.detail.message);
		void load();
	}

	// ── helpers for the datetime input ────────────────────────────────────────
	function nowLocalInput(): string {
		const d = new Date();
		const p = (n: number) => String(n).padStart(2, '0');
		return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
	}
	function toLocalInput(iso: string): string {
		const d = new Date(iso);
		const p = (n: number) => String(n).padStart(2, '0');
		return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
	}

	onMount(() => {
		dismissFeedback();
		void load();
		void loadMembers();
		// Deep-link segments: ?tab=completed / ?tab=rules.
		const initial = new URL(window.location.href).searchParams.get('tab');
		if (initial === 'completed' || initial === 'rules') setTab(initial);
	});

	afterNavigate(({ to }) => {
		const t = to?.url.searchParams.get('tab');
		if (t === 'completed' || t === 'rules') setTab(t);
	});
</script>

<svelte:head><title>Notifications · CribTracker</title></svelte:head>

<FeedbackToasts />

<div class="max-w-4xl mx-auto px-4 py-4 md:py-6">
	<div class="mb-4">
		<h1 class="text-2xl font-display font-semibold text-ink">Notifications</h1>
		<p class="text-sm text-ink-soft mt-1">What needs attention, what you have already handled, and the rules behind it.</p>
	</div>

	{#if error}<p class="text-sm text-danger-text mb-3">{error}</p>{/if}

	{#if loaded}
		<div class="inline-flex rounded-lg bg-surface2 p-1 border border-line-soft mb-4" role="tablist" aria-label="Notifications">
			{#each TAB_LIST as t (t)}
				<button
					type="button"
					on:click={() => setTab(t)}
					class="h-9 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 {tab === t ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft hover:text-ink'}"
					aria-selected={tab === t}
					role="tab"
				>
					{#if t === 'active'}Active{/if}
					{#if t === 'completed'}Completed{/if}
					{#if t === 'rules'}Rules{/if}
					{#if t === 'active' && firingCount > 0}
						<span class="px-1.5 rounded-full bg-primary text-on-primary text-[10px] leading-4">{firingCount}</span>
					{/if}
				</button>
			{/each}
		</div>

		{#if tab === 'active'}
			<section class="bg-surface rounded-xl shadow-sm border border-line-soft p-4 mb-4">
				<h2 class="text-lg font-display font-semibold mb-1">Needs attention now</h2>
				{#if allQuiet}
					<p class="text-sm text-ink-soft" data-testid="all-quiet">Nothing is firing. Every rule you have is satisfied.</p>
				{:else}
					<ul class="divide-y divide-line-soft" data-testid="firing-list">
						{#each firingActivity as r (r.id)}
							<li class="py-2.5 flex items-center justify-between gap-3">
								<div class="min-w-0 text-sm">
									<p class="font-semibold text-ink">{describe(r)}</p>
									<p class="text-xs text-ink-soft">
										{#if r.kind === 'inactivity' || r.conditions?.length}
											{r.targetId ? memberNameFor(r.targetId) : 'Anyone in family'} · {sinceLabel(r)}
										{:else}
											Every {r.intervalDays}d · {sinceLabel(r)}
										{/if}
									</p>
								</div>
								<div class="shrink-0 flex items-center gap-1.5">
									{#if r.kind === 'interval' && r.conditions.length === 0}
										<button type="button" on:click={() => markDone(r)} class="h-9 px-3 rounded-md bg-primary text-on-primary text-xs font-semibold">Done</button>
										<button type="button" on:click={() => openManualForReminder(r)} class="h-9 px-2.5 rounded-md border border-line text-xs text-ink-soft hover:text-ink" aria-label="Details">Details</button>
									{:else}
										<button type="button" on:click={() => openLogForReminder(r)} class="h-9 px-3 rounded-md bg-primary text-on-primary text-xs font-semibold">Log {categoryLabel(r.conditions[0]?.category)}</button>
									{/if}
								</div>
							</li>
						{/each}
						{#each inventoryAlerts as a (a.ruleId + '-' + a.itemId)}
							<li class="py-2.5 flex items-center justify-between gap-3">
								<div class="min-w-0 text-sm">
									<p class="font-semibold text-ink">{a.itemName}</p>
									<p class="text-xs text-ink-soft">{a.message}</p>
								</div>
								<div class="shrink-0">
									<a href="/inventory" class="h-9 px-3 rounded-md border border-line text-xs font-semibold text-ink hover:bg-surface2 inline-flex items-center">Restock →</a>
								</div>
							</li>
						{/each}
						{#each dueMedications as med (med.id)}
							<li class="py-2.5 flex items-center justify-between gap-3">
								<div class="min-w-0 text-sm">
									<p class="font-semibold text-ink">{med.name}{med.dose ? ` · ${med.dose}` : ''}</p>
									<p class="text-xs text-ink-soft">{med.memberName} · {dueLabel(med)}</p>
								</div>
								<div class="shrink-0 flex items-center gap-1.5">
									<button type="button" on:click={() => takeDose(med)} disabled={takingId === med.id} class="h-9 px-3 rounded-md bg-primary text-on-primary text-xs font-semibold disabled:opacity-50">Taken</button>
									<button type="button" on:click={() => openDoseDetails(med)} class="h-9 px-2.5 rounded-md border border-line text-xs text-ink-soft hover:text-ink" aria-label="Details">Details</button>
								</div>
							</li>
						{/each}
					</ul>
				{/if}
			</section>

			{#if recentCompletions.length > 0}
				<section class="bg-surface rounded-xl shadow-sm border border-line-soft p-4">
					<div class="flex items-center justify-between gap-3 mb-1">
						<h2 class="text-sm font-semibold text-ink">Recently completed</h2>
						<button type="button" on:click={() => setTab('completed')} class="h-9 px-2.5 text-xs font-semibold text-ink-soft hover:text-ink">View all →</button>
					</div>
					<ul class="divide-y divide-line-soft">
						{#each recentCompletions as it (it.kind + '-' + it.id)}
							<li class="py-2 flex items-center justify-between gap-3">
								<span class="min-w-0 text-sm text-ink">
									{'✓ '}{it.label}{it.dose ? ` · ${it.dose}` : ''}
									<span class="text-ink-soft"> · {relTime(it.completedAt)}</span>
									{#if it.completedByName}<span class="text-ink-soft"> · by {it.completedByName}</span>{/if}
								</span>
								{#if it.kind === 'reminder'}
									<button type="button" on:click={() => undoCompletion(it)} class="h-9 px-2.5 shrink-0 text-xs font-semibold text-ink-soft border border-line rounded-md hover:text-ink">Undo</button>
								{/if}
							</li>
						{/each}
					</ul>
				</section>
			{/if}
		{/if}

		{#if tab === 'completed'}
			<section class="bg-surface rounded-xl shadow-sm border border-line-soft p-4" data-testid="completed-history">
				<div class="flex flex-wrap items-center gap-3 mb-3">
					<select bind:value={kindFilter} on:change={() => loadCompletions(true)} class="h-9 px-3 py-2 border border-line rounded-md bg-surface text-ink text-sm" aria-label="Kind">
						<option value="all">All completed</option>
						<option value="reminders">Reminders &amp; chores</option>
						<option value="medications">Medications</option>
					</select>
					{#if members.length > 1}
						<select value={memberFilter ?? ''} on:change={(e) => { memberFilter = e.currentTarget.value === '' ? null : Number(e.currentTarget.value); void loadCompletions(true); }} class="h-9 px-3 py-2 border border-line rounded-md bg-surface text-ink text-sm" aria-label="Member">
							<option value="">Whole family</option>
							{#each members as m}<option value={m.id}>{m.name}</option>{/each}
						</select>
					{/if}
				</div>

				{#if historyItems.length === 0}
					<p class="text-sm text-ink-soft">Nothing completed yet.</p>
				{:else}
					<ul class="divide-y divide-line-soft">
						{#each historyItems as it (it.kind + '-' + it.id)}
							<li class="py-2.5 flex items-start justify-between gap-3">
								<div class="min-w-0 text-sm">
									<p class="text-ink font-medium">{it.label}{it.dose ? ` · ${it.dose}` : ''}</p>
									<p class="text-xs text-ink-soft">
										{kindContext(it)}
										<span class="opacity-75"> · {whenLabel(it.completedAt)}</span>
										{#if it.completedByName} · by {it.completedByName}{/if}
									</p>
									{#if it.notes}<p class="text-xs text-ink-soft mt-0.5">{it.notes}</p>{/if}
								</div>
								{#if it.kind === 'reminder'}
									<div class="shrink-0 flex items-center gap-1.5">
										<button type="button" on:click={() => openManualForCompletion(it)} class="h-9 px-2.5 rounded-md border border-line text-xs text-ink-soft hover:text-ink">Edit</button>
										<button type="button" on:click={() => undoCompletion(it)} class="h-9 px-2.5 rounded-md border border-line text-xs text-ink-soft hover:text-ink">Undo</button>
									</div>
								{/if}
							</li>
						{/each}
					</ul>
					{#if completionHasMore}
						<div class="mt-3">
							<button type="button" on:click={() => { completionOffset += completionLimit; void loadCompletions(); }} class="h-9 px-3 rounded-md border border-line text-xs font-semibold text-ink hover:bg-surface2">Load more</button>
						</div>
					{/if}
				{/if}
			</section>
		{/if}

		{#if tab === 'rules'}
			<section class="space-y-4">
				<div class="bg-surface rounded-xl shadow-sm border border-line-soft p-4">
					<h2 class="text-lg font-display font-semibold mb-1">Tracking rules</h2>
					<p class="text-sm text-ink-soft mb-3">Nudge everyone when something has not been logged for a while, or when a routine is due.</p>
					<ActivityRules on:changed={refresh} />
				</div>

				<div class="bg-surface rounded-xl shadow-sm border border-line-soft p-4">
					<h2 class="text-lg font-display font-semibold mb-1">Inventory rules</h2>
					<p class="text-sm text-ink-soft mb-3">Nudge the family, or one named caregiver, when stock runs low, a date is outgrowing its size, or an item expires.</p>
					<InventoryRules on:changed={refresh} />
					<p class="text-xs text-ink-soft mt-3">
						Inventory itself, including recounts and resetting a count, lives on the
						<a href="/inventory" class="underline">inventory page</a>.
					</p>
				</div>

				<div class="bg-surface rounded-xl shadow-sm border border-line-soft p-4">
					<h2 class="text-lg font-display font-semibold mb-1">Email</h2>
					<p class="text-sm text-ink-soft mb-3">
						Emails each currently firing inventory alert to the caregivers it is addressed to.
					</p>
					<div class="flex flex-wrap items-center gap-3">
						<button
							type="button"
							on:click={sendEmail}
							disabled={sending}
							data-testid="send-digest"
							class="h-9 px-3 rounded-md bg-primary text-on-primary text-sm font-semibold disabled:opacity-50"
						>{sending ? 'Sending…' : 'Send digest now'}</button>
						{#if !schedule}
							<p class="text-sm text-ink-soft">Checking the schedule…</p>
						{:else if schedule.enabled}
							<p class="text-sm text-ink-soft">CribTracker checks automatically, so you only hear about an item that changed.</p>
						{:else}
							<p class="text-sm text-ink-soft">Automatic digests are turned off on this server.</p>
						{/if}
					</div>
					<details class="mt-3 text-xs text-ink-soft">
						<summary class="cursor-pointer hover:text-ink">How digest emails work</summary>
						<p class="mt-1">Only confirmed addresses are emailed, so someone who never verified will not hear about it. Tracking reminders and medication doses are shown in the app but are not emailed yet. Upcoming appointments have their own weekly email, turned on under <a href="/settings" class="underline">Settings</a>. You only hear about an item when it first matches, so an unchanged item will not keep emailing you.</p>
					</details>
					<p class="text-xs text-ink-soft mt-3" data-testid="schedule-note">
						{#if !schedule}
							Checking the schedule…
						{:else if schedule.enabled}
							CribTracker checks on its own{schedule.running ? ` every ${schedule.intervalMinutes} minute${schedule.intervalMinutes === 1 ? '' : 's'}` : ''}, so you do not need to open the app.
						{:else}
							Automatic digests are turned off on this server, so only the button above will send email.
						{/if}
					</p>
				</div>
			</section>
		{/if}
	{/if}
</div>

<!-- In-place logging for condition-backed reminders -->
<LogDrawer
	bind:open={logOpen}
	kind={logKind}
	{familyId}
	memberId={logMemberId}
	members={members}
	on:saved={onLogged}
	on:error={(e) => fail(e.detail.message)}
	on:notice={(e) => notify(e.detail.message)}
/>

<!-- Backdate / notes / edit for manual reminders and medication doses -->
<LogSheet bind:open={manualOpen} title={manualTitle}>
	<div class="px-4 pb-4 space-y-3">
		<div>
			<label for="mc-at" class="block text-xs text-ink-soft mb-1">When</label>
			<input id="mc-at" type="datetime-local" bind:value={manualCompletedAt} class="w-full px-3 py-2 border border-line rounded-md bg-surface text-ink text-sm" />
		</div>
		<div>
			<label for="mc-notes" class="block text-xs text-ink-soft mb-1">Note (optional)</label>
			<textarea id="mc-notes" bind:value={manualNotes} rows="2" class="w-full px-3 py-2 border border-line rounded-md bg-surface text-ink text-sm" placeholder="Anything the family should know"></textarea>
		</div>
		<button type="button" on:click={submitManual} disabled={manualBusy} class="h-11 w-full px-3 rounded-md bg-primary text-on-primary text-sm font-semibold disabled:opacity-50">
			Save
		</button>
	</div>
</LogSheet>
