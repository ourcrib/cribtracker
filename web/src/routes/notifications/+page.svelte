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
	import { apiError } from '$lib/logging/recent';
	import ActivityRules from '$lib/components/logging/ActivityRules.svelte';
	import InventoryRules from '$lib/components/logging/InventoryRules.svelte';
	import LogDrawer from '$lib/components/logging/LogDrawer.svelte';
	import LogSheet from '$lib/components/LogSheet.svelte';
	import FeedbackToasts from '$lib/components/FeedbackToasts.svelte';
	import { notify, fail, dismissFeedback } from '$lib/stores/feedback';
	import { refreshNotificationCount } from '$lib/stores/notificationCount';

	let loaded = false;
	let error = '';
	let inventoryAlerts: InventoryAlert[] = [];
	let activity: Reminder[] = [];
	let dueMedications: Medication[] = [];
	let takingId: number | null = null;
	let sending = false;
	let schedule: NotifySchedule | null = null;

	// Top 5 unfiltered completions for the slim "Completed" summary bar.
	let recentCompletions: CompletionItem[] = [];
	// The unfiltered total (before kind/member filters) for the count badge.
	let unfilteredTotal = 0;

	// The expandable history: filtered, paginated.
	let historyItems: CompletionItem[] = [];
	let completionTotal = 0;
	let completionLimit = 25;
	let completionOffset = 0;
	let completionHasMore = false;
	let kindFilter: 'all' | 'reminders' | 'medications' = 'all';
	let memberFilter: number | null = null;
	let members: { id: number; name: string; trackable: boolean }[] = [];
	let familyId: string | null = null;

	// The collapsible Completed history is closed by default.
	let historyOpen = false;
	let historyLoaded = false;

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
	// the evaluator's `breast_or_pump` alias and any singular name onto a real
	// log category id.
	const CONDITION_ALIASES: Record<string, string> = {
		breast_or_pump: 'feeds',
		diaper: 'diapers',
		feed: 'feeds',
		vaccine: 'vaccines',
		mood: 'moods',
		vital: 'vitals',
		solid: 'solids',
		routine: 'routines',
	};
	function logCategoryFor(conditionCategory: string | null | undefined): string {
		if (!conditionCategory) return 'routines';
		const alias = CONDITION_ALIASES[conditionCategory];
		if (alias) return alias;
		if (CATEGORIES.some((c) => c.id === conditionCategory)) return conditionCategory;
		return 'routines';
	}

	// Natural button copy: "Log diaper change", "Log feed", never "Log activity".
	function categoryLabel(id: string | null | undefined): string {
		return reminderNoun(id ?? null);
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
			unfilteredTotal = Number(comps.data.total ?? 0);
			await refreshNotificationCount();
			// If the history drawer has already been opened, keep it fresh after a
			// Done/Taken (or any other load) so it is never stuck on stale rows.
			if (historyLoaded) await loadCompletions(true);
		} catch (e: any) {
			if (e?.response?.status === 401) { await goto('/login'); return; }
			error = apiError(e, 'Could not load notifications.');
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
			historyLoaded = true;
		} catch (e: any) {
			error = apiError(e, 'Could not load completion history.');
		}
	}

	function toggleHistory() {
		historyOpen = !historyOpen;
		if (historyOpen && !historyLoaded) void loadCompletions(true);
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

	/** The member a family-wide condition rule should log against. */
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

	// ── Active: complete / log actions ────────────────────────────────────────

	async function markDone(r: Reminder) {
		try {
			await remindersAPI.done(r.id);
			notify(`${r.label || r.category} marked done`);
			await load();
		} catch (e: any) {
			fail(apiError(e, 'Could not mark that done.'));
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
			fail(apiError(e, 'Could not save.'));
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
				if (historyLoaded) await loadCompletions(true);
			} catch (e: any) {
				fail(apiError(e, 'Could not undo that completion.'));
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
			fail(apiError(e, 'Could not record the dose.'));
		} finally {
			takingId = null;
		}
	}

	// ── descriptions ──────────────────────────────────────────────────────────

	function conciseMeta(r: Reminder): string {
		if (r.kind === 'inactivity' || r.conditions?.length) {
			return `${r.targetId ? memberNameFor(r.targetId) : 'anyone'} · ${sinceLabel(r)}`;
		}
		// Manual interval rules already render "every Xd" in describe(), so just
		// the last-done hint avoids "every 7d · every 7d".
		return sinceLabel(r);
	}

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
			fail(apiError(e, 'Could not send.'));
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
		// Deep-link: ?tab=completed or #completed opens the history drawer.
		const url = new URL(window.location.href);
		if (url.searchParams.get('tab') === 'completed' || url.hash === '#completed') {
			historyOpen = true;
			void loadCompletions(true);
		}
	});

	afterNavigate(({ to }) => {
		if (to?.url.searchParams.get('tab') === 'completed' || to?.url.hash === '#completed') {
			historyOpen = true;
			void loadCompletions(true);
		}
	});
</script>

<svelte:head><title>Notifications · CribTracker</title></svelte:head>

<FeedbackToasts />

<div class="max-w-2xl mx-auto px-4 py-4 md:py-6">
	<h1 class="text-xl font-display font-semibold text-ink mb-3">Notifications</h1>

	{#if error}<p class="text-sm text-danger-text mb-3">{error}</p>{/if}

	{#if loaded}
		{#if allQuiet}
			<div class="bg-surface rounded-lg border border-line-soft px-3.5 py-2.5 mb-3 text-sm text-ink-soft" data-testid="all-quiet">Nothing is firing right now.</div>
		{:else}
			<section class="bg-danger border border-danger-line text-danger-text rounded-lg px-3.5 py-2 mb-3">
				<ul class="divide-y divide-danger-line/30" data-testid="firing-list">
					{#each firingActivity as r (r.id)}
						<li class="py-1.5 flex items-center justify-between gap-2.5">
							<span class="min-w-0 text-xs sm:text-sm text-danger-text">
								<span class="font-semibold">{describe(r)}</span>
								<span class="opacity-85"> · {conciseMeta(r)}</span>
							</span>
							{#if r.conditions && r.conditions.length > 0}
								<button type="button" on:click={() => openLogForReminder(r)} class="h-9 px-3 rounded-md bg-surface text-ink border border-danger-line/40 text-xs font-semibold hover:bg-surface2 shrink-0">Log {categoryLabel(r.conditions[0]?.category)}</button>
							{:else}
								<button type="button" on:click={() => markDone(r)} class="h-9 px-3 rounded-md bg-surface text-ink border border-danger-line/40 text-xs font-semibold hover:bg-surface2 shrink-0">Done</button>
							{/if}
						</li>
					{/each}
					{#each inventoryAlerts as a (a.ruleId + '-' + a.itemId)}
						<li class="py-1.5 flex items-center justify-between gap-2.5">
							<span class="min-w-0 text-xs sm:text-sm text-danger-text">
								<span class="font-semibold">{a.itemName}</span>
								<span class="opacity-85"> · {a.message}</span>
							</span>
							<a href="/inventory" class="h-9 px-3 rounded-md bg-surface text-ink border border-danger-line/40 text-xs font-semibold hover:bg-surface2 shrink-0 inline-flex items-center">Restock →</a>
						</li>
					{/each}
					{#each dueMedications as med (med.id)}
						<li class="py-1.5 flex items-center justify-between gap-2.5">
							<span class="min-w-0 text-xs sm:text-sm text-danger-text">
								<span class="font-semibold">{med.name}{med.dose ? ` · ${med.dose}` : ''}</span>
								<span class="opacity-85"> · {med.memberName} · {dueLabel(med)}</span>
							</span>
							<button type="button" on:click={() => takeDose(med)} disabled={takingId === med.id} class="h-9 px-3 rounded-md bg-surface text-ink border border-danger-line/40 text-xs font-semibold hover:bg-surface2 disabled:opacity-50 shrink-0">Taken</button>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		<!-- Slim collapsible Completed history bar -->
		<section class="bg-surface rounded-lg border border-line-soft mb-3">
			<button
				type="button"
				on:click={toggleHistory}
				class="w-full h-11 px-3.5 flex items-center justify-between gap-2 text-left"
				aria-expanded={historyOpen}
				data-testid="completed-toggle"
			>
				<span class="min-w-0 truncate text-sm">
					<span class="font-display font-semibold text-ink">Completed</span>
					{#if recentCompletions[0]}
						<span class="text-xs text-ink-soft ml-1.5">· Latest: {recentCompletions[0].label} ({relTime(recentCompletions[0].completedAt)}{recentCompletions[0].completedByName ? ` by ${recentCompletions[0].completedByName}` : ''})</span>
					{/if}
				</span>
				<span class="shrink-0 text-xs font-semibold text-ink-soft">{unfilteredTotal || recentCompletions.length} {historyOpen ? '▴' : '▾'}</span>
			</button>
			{#if historyOpen}
				<div class="px-3.5 pb-3.5 pt-1 border-t border-line-soft" data-testid="completed-history">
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
				</div>
			{/if}
		</section>

		<!-- Compact rule + email cards -->
		<div class="space-y-3">
			<section class="bg-surface rounded-lg border border-line-soft p-3.5">
				<ActivityRules title="Tracking rules" on:changed={refresh} />
				<p class="text-xs text-ink-soft mt-2">Nudge everyone when something has not been logged for a while, or when a routine is due.</p>
			</section>

			<section class="bg-surface rounded-lg border border-line-soft p-3.5">
				<InventoryRules title="Inventory rules" on:changed={refresh} />
				<p class="text-xs text-ink-soft mt-2">Nudge the family, or one named caregiver, when stock runs low, a date is outgrowing its size, or an item expires.</p>
			</section>

			<section class="bg-surface rounded-lg border border-line-soft p-3.5">
				<h2 class="text-base font-display font-semibold text-ink mb-1">Email</h2>
				<p class="text-xs text-ink-soft mb-2">Emails each currently firing inventory alert to the caregivers it is addressed to.</p>
				<div class="flex flex-wrap items-center gap-3">
					<button
						type="button"
						on:click={sendEmail}
						disabled={sending}
						data-testid="send-digest"
						class="h-9 px-3 rounded-md bg-primary text-on-primary text-sm font-semibold disabled:opacity-50"
					>{sending ? 'Sending…' : 'Send digest now'}</button>
					{#if !schedule}
						<p class="text-xs text-ink-soft">Checking the schedule…</p>
					{:else if schedule.enabled}
						<p class="text-xs text-ink-soft">CribTracker checks automatically, so you only hear about an item that changed.</p>
					{:else}
						<p class="text-xs text-ink-soft">Automatic digests are turned off on this server.</p>
					{/if}
				</div>
				<details class="mt-2 text-xs text-ink-soft">
					<summary class="cursor-pointer hover:text-ink">How digest emails work</summary>
					<p class="mt-1">Only confirmed addresses are emailed, so someone who never verified will not hear about it. Tracking reminders and medication doses are shown in the app but are not emailed yet. Upcoming appointments have their own weekly email, turned on under <a href="/settings" class="underline">Settings</a>. You only hear about an item when it first matches, so an unchanged item will not keep emailing you.</p>
				</details>
				<p class="text-xs text-ink-soft mt-2" data-testid="schedule-note">
					{#if !schedule}
						Checking the schedule…
					{:else if schedule.enabled}
						CribTracker checks on its own{schedule.running ? ` every ${schedule.intervalMinutes} minute${schedule.intervalMinutes === 1 ? '' : 's'}` : ''}, so you do not need to open the app.
					{:else}
						Automatic digests are turned off on this server, so only the button above will send email.
					{/if}
				</p>
			</section>
		</div>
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
