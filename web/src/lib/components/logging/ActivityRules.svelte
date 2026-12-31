<script lang="ts">
	import { createEventDispatcher, onMount } from 'svelte';
	import { reminderNoun, reminderPhrase } from '$lib/shared';
	import { familiesAPI } from '$lib/api/family';
	import { remindersAPI } from '$lib/api/notifications';
	import type { Reminder, ReminderCatalogCategory, ReminderMatch } from '$lib/api/types';
	import { zonedOptions } from '$lib/logging/format';
	import { apiError } from '$lib/logging/recent';
	import { notify, fail } from '$lib/stores/feedback';

	const dispatch = createEventDispatcher<{ changed: void }>();

	// The card's heading, rendered inline with the Add rule/Cancel button by this
	// component so the two sit on one header row (owned by the parent page).
	export let title = '';

	interface DraftCondition { category: string; values: string[] }

	let rules: Reminder[] = [];
	let catalog: ReminderCatalogCategory[] = [];
	let members: { id: number; name: string }[] = [];
	let loading = true;
	let error = '';

	// The builder is collapsed by default so the rule list is scannable.
	let showForm = false;
	/** null = adding; a number = editing that rule. */
	let editingId: number | null = null;
	let kind: 'inactivity' | 'interval' = 'inactivity';
	let draft: DraftCondition[] = [{ category: '', values: [] }];
	let match: ReminderMatch = 'any';
	let amount = '3';
	let label = '';
	let targetMemberId: number | null = null;

	function optionsFor(category: string): string[] {
		return catalog.find((c) => c.id === category)?.options ?? [];
	}

	function labelFor(category: string): string {
		return catalog.find((c) => c.id === category)?.label ?? category;
	}

	function describe(r: Reminder): string {
		if (r.kind === 'inactivity') {
			const what = r.conditions.length ? reminderPhrase(r.conditions, r.match) : reminderNoun(r.category);
			return `no ${what} in ${r.hours}h`;
		}
		if (r.conditions.length) return `no ${reminderPhrase(r.conditions, r.match)} in ${r.intervalDays}d`;
		return `${r.label || r.category} — every ${r.intervalDays}d`;
	}

	function lastDone(r: Reminder): string {
		if (r.kind !== 'interval' || r.conditions.length > 0) return '';
		if (!r.since) return 'never done';
		const when = new Date(r.since).toLocaleString(undefined, zonedOptions());
		return `last done ${when}${r.lastCompletedByName ? ` by ${r.lastCompletedByName}` : ''}`;
	}

	async function load() {
		loading = true;
		try {
			const [res, cat] = await Promise.all([remindersAPI.list(), remindersAPI.catalog()]);
			rules = res.data.reminders ?? [];
			catalog = cat.data.categories ?? [];
			if (!showForm && !draft[0]?.category && catalog[0]) draft = [{ category: catalog[0].id, values: [] }];
			try {
				const famRes = await familiesAPI.list();
				const families = famRes.data.families ?? [];
				const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('cribtracker.defaultFamily') : null;
				const active = families.find((f: any) => f.familyId === saved) ?? families[0];
				if (active) {
					const m = await familiesAPI.members(active.familyId);
					members = (m.data.members ?? []).map((x: any) => ({ id: Number(x.id), name: x.name }));
				}
			} catch { members = []; }
		} catch (e: any) {
			error = apiError(e, 'Could not load reminders.');
		} finally {
			loading = false;
		}
	}

	function addCondition() {
		draft = [...draft, { category: catalog[0]?.id ?? '', values: [] }];
	}

	function removeCondition(index: number) {
		draft = draft.filter((_, i) => i !== index);
	}

	function setCategory(index: number, category: string) {
		draft = draft.map((c, i) => (i === index ? { category, values: [] } : c));
	}

	function toggleValue(index: number, value: string) {
		draft = draft.map((c, i) => {
			if (i !== index) return c;
			const has = c.values.includes(value);
			return { ...c, values: has ? c.values.filter((v) => v !== value) : [...c.values, value] };
		});
	}

	function resetForm() {
		editingId = null;
		kind = 'inactivity';
		draft = [{ category: catalog[0]?.id ?? '', values: [] }];
		match = 'any';
		amount = '3';
		label = '';
		targetMemberId = null;
		error = '';
	}

	function openAdd() {
		resetForm();
		showForm = true;
	}

	function startEdit(rule: Reminder) {
		editingId = rule.id;
		kind = rule.kind === 'interval' ? 'interval' : rule.kind === 'inactivity' ? 'inactivity' : (rule.intervalDays ? 'interval' : 'inactivity');
		match = rule.match;
		amount = kind === 'inactivity' ? String(rule.hours ?? 3) : String(rule.intervalDays ?? 3);
		label = rule.label ?? '';
		targetMemberId = rule.targetId;
		draft = rule.conditions.length
			? rule.conditions.map((c) => ({ category: c.category, values: c.values ?? [] }))
			: [{ category: '', values: [] }];
		error = '';
		showForm = true;
	}

	function cancel() {
		resetForm();
		showForm = false;
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		error = '';
		const n = Number(amount);
		if (!Number.isFinite(n) || n <= 0) { error = 'Enter how many hours or days.'; return; }
		const conditions = draft
			.filter((c) => c.category)
			.map((c) => (c.values.length ? { category: c.category, values: c.values } : { category: c.category }));
		const isManualInterval = kind === 'interval' && conditions.length === 0;
		try {
			if (kind === 'inactivity' && conditions.length === 0) { error = 'Choose at least one thing to watch.'; return; }
			if (isManualInterval && !label.trim()) { error = 'Name the chore, or watch for something.'; return; }
			if (editingId === null) {
				await remindersAPI.create({
					kind,
					conditions: conditions.length ? conditions : undefined,
					match,
					hours: kind === 'inactivity' ? n : undefined,
					intervalDays: kind === 'interval' ? n : undefined,
					targetType: (targetMemberId ? 'member' : 'home') as 'member' | 'home',
					targetId: targetMemberId ?? undefined,
					label: isManualInterval && label.trim() ? label.trim() : undefined,
					category: isManualInterval ? 'custom' : undefined,
				});
				notify('Reminder added');
			} else {
				// On update (PUT), cleared nullable fields must be sent as explicit
				// `null` so switching a rule between manual and condition-backed
				// actually clears the old columns in the DB.
				await remindersAPI.update(editingId, {
					kind,
					conditions: conditions.length ? conditions : null,
					match,
					hours: kind === 'inactivity' ? n : null,
					intervalDays: kind === 'interval' ? n : null,
					targetType: (targetMemberId ? 'member' : 'home') as 'member' | 'home',
					targetId: targetMemberId ?? null,
					label: isManualInterval && label.trim() ? label.trim() : null,
					category: isManualInterval ? 'custom' : (conditions[0]?.category ?? null),
				});
				notify('Reminder updated');
			}
			cancel();
			await load();
			dispatch('changed');
		} catch (e: any) {
			error = apiError(e, 'Could not save that reminder.');
		}
	}

	async function toggleEnabled(rule: Reminder) {
		try {
			await remindersAPI.update(rule.id, { enabled: !rule.enabled });
			notify(rule.enabled ? 'Reminder paused' : 'Reminder resumed');
			await load();
			dispatch('changed');
		} catch (e: any) {
			fail(apiError(e, 'Could not update that reminder.'));
		}
	}

	/** The rule currently loaded in the edit form, if editing one. */
	function editingRule(): Reminder | undefined {
		return editingId === null ? undefined : rules.find((r) => r.id === editingId);
	}

	async function toggleEditingEnabled() {
		const rule = editingRule();
		if (rule) await toggleEnabled(rule);
	}

	async function remove(id: number) {
		if (!confirm('Remove this rule?')) return;
		try {
			await remindersAPI.remove(id);
			notify('Reminder removed');
			if (editingId === id) cancel();
			await load();
			dispatch('changed');
		} catch (e: any) {
			fail(apiError(e, 'Could not remove that reminder.'));
		}
	}

	onMount(load);
</script>

<div data-testid="activity-rules">
	<div class="flex items-center justify-between gap-2 mb-2">
		{#if title}<h2 class="text-base font-display font-semibold text-ink">{title}</h2>{/if}
		{#if showForm}
			<button type="button" on:click={cancel} class="h-9 px-3 rounded-md bg-surface2 text-ink-soft text-xs font-semibold border border-line-soft">Cancel</button>
		{:else}
			<button type="button" on:click={openAdd} class="h-9 px-3 rounded-md bg-primary text-on-primary text-xs font-semibold">Add rule</button>
		{/if}
	</div>

	{#if loading}
		<p class="text-sm text-ink-soft">Loading…</p>
	{:else}
		{#if rules.length === 0}
			<p class="text-sm text-ink-soft mb-3">None yet.</p>
		{:else}
			<ul class="space-y-2 mb-3">
				{#each rules as rule (rule.id)}
					<li class="flex items-center justify-between gap-2 bg-surface2 rounded-md px-3 py-2 text-sm" class:opacity-60={!rule.enabled}>
						<span class="text-ink" class:text-danger-text={rule.overdue}>
							{describe(rule)}
							{#if rule.targetId}
								<span class="text-ink-soft"> · {members.find((m) => m.id === rule.targetId)?.name ?? 'one person'}</span>
							{:else}
								<span class="text-ink-soft"> · anyone in the family</span>
							{/if}
							{#if lastDone(rule)}<span class="text-ink-soft"> · {lastDone(rule)}</span>{/if}
						</span>
						<span class="shrink-0 flex items-center gap-1.5">
							<button type="button" on:click={() => startEdit(rule)} class="h-9 px-2.5 rounded-md border border-line text-xs text-ink-soft hover:text-ink">Edit</button>
						</span>
					</li>
				{/each}
			</ul>
		{/if}

		{#if showForm}
			<form on:submit={save} class="space-y-3 border border-line-soft rounded-lg p-3">
				<div class="text-sm font-semibold text-ink">{editingId === null ? 'New rule' : 'Edit rule'}</div>
				{#if editingId !== null}
					<div class="flex items-center gap-2">
						<button type="button" on:click={toggleEditingEnabled} class="h-9 px-2.5 rounded-md border border-line text-xs text-ink-soft hover:text-ink">{editingRule()?.enabled ? 'Pause' : 'Resume'}</button>
						<button type="button" on:click={() => { if (editingId !== null) remove(editingId); }} class="h-9 px-2.5 rounded-md border border-line text-xs text-danger-text hover:text-ink">Remove</button>
					</div>
				{/if}
				<div class="flex flex-wrap items-end gap-2">
					<div>
						<label for="ar-kind" class="block text-xs text-ink-soft mb-1">Kind</label>
						<select id="ar-kind" bind:value={kind} class="px-3 py-2 border border-line rounded-md bg-surface text-ink text-sm h-9">
							<option value="inactivity">Nothing logged in</option>
							<option value="interval">Do every</option>
						</select>
					</div>
					<div class="min-w-[12rem]">
						<label for="ar-target" class="block text-xs text-ink-soft mb-1">About</label>
						<select id="ar-target" value={targetMemberId ?? ''} on:change={(e) => (targetMemberId = e.currentTarget.value === '' ? null : Number(e.currentTarget.value))} class="px-3 py-2 border border-line rounded-md bg-surface text-ink text-sm w-full h-9">
							<option value="">Anyone in the family</option>
							{#each members as m}<option value={m.id}>{m.name}</option>{/each}
						</select>
					</div>
					<div>
						<label for="ar-amount" class="block text-xs text-ink-soft mb-1">{kind === 'inactivity' ? 'Hours' : 'Days'}</label>
						<input id="ar-amount" type="number" min="1" bind:value={amount} class="w-20 px-2 py-2 border border-line rounded-md bg-surface text-ink text-sm h-9" />
					</div>
				</div>

				<div class="space-y-2">
					<div class="text-xs font-semibold text-ink-soft">Watch for{kind === 'interval' ? ' (optional)' : ''}</div>
					{#each draft as condition, i}
						<div class="bg-surface2 rounded-md p-2 space-y-2" data-testid="condition-row">
							<div class="flex items-center gap-2">
								<select value={condition.category} on:change={(e) => setCategory(i, e.currentTarget.value)} class="px-3 py-2 border border-line rounded-md bg-surface text-ink text-sm" aria-label="Thing to watch for">
									{#each catalog as c}<option value={c.id}>{c.label}</option>{/each}
								</select>
								{#if draft.length > 1 || kind === 'interval'}
									<button type="button" on:click={() => removeCondition(i)} class="ml-auto text-xs text-ink-soft hover:text-danger-text">Remove</button>
								{/if}
							</div>
							{#if optionsFor(condition.category).length > 0}
								<div class="flex flex-wrap items-center gap-1.5">
									<span class="text-xs text-ink-soft">only</span>
									{#each optionsFor(condition.category) as value}
										<button type="button" on:click={() => toggleValue(i, value)} class="{condition.values.includes(value) ? 'bg-primary text-on-primary border-primary' : 'bg-surface text-ink-soft border-line-soft'} px-2 py-1 rounded-full border text-xs" aria-pressed={condition.values.includes(value)}>{value}</button>
									{/each}
									{#if condition.values.length === 0}
										<span class="text-xs text-ink-soft">— any type of {labelFor(condition.category).toLowerCase()}</span>
									{/if}
								</div>
							{/if}
						</div>
					{/each}
					<div class="flex flex-wrap items-center gap-2">
						<button type="button" on:click={addCondition} class="text-xs text-accent hover:underline">+ Watch for another</button>
						{#if draft.length > 1}
							<label for="ar-match" class="ml-auto text-xs text-ink-soft">Clear when</label>
							<select id="ar-match" bind:value={match} class="px-2 py-1 border border-line rounded-md bg-surface text-ink text-xs">
								<option value="any">one of them happens</option>
								<option value="all">all of them happen</option>
							</select>
						{/if}
					</div>
					{#if kind === 'interval' && draft.length === 0}
						<div>
							<label for="ar-cat2" class="block text-xs text-ink-soft mb-1">A chore you mark done</label>
							<input id="ar-cat2" type="text" bind:value={label} class="w-64 px-2 py-2 border border-line rounded-md bg-surface text-ink text-sm h-9" placeholder="Change furnace filter" />
						</div>
					{/if}
				</div>

				<div class="flex items-center gap-2">
					<button type="submit" class="h-9 bg-primary text-on-primary px-3 rounded-md text-sm font-semibold">{editingId === null ? 'Add' : 'Save'}</button>
					<button type="button" on:click={cancel} class="h-9 px-3 rounded-md border border-line text-sm text-ink-soft hover:text-ink">Cancel</button>
				</div>
			</form>
		{/if}
	{/if}
	{#if error}<p class="text-sm text-danger-text mt-2">{error}</p>{/if}
</div>
