<script lang="ts">
	import { onMount } from 'svelte';
	import { solidsAPI } from '$lib/api/records';
	import {
		buildSolidsChecklistReport,
		filterChecklist,
		groupFoods,
		FOOD_GROUP_LABELS,
		type SolidsChecklistReport,
		type SolidsView,
		type SolidsFilter,
		type FoodGroup,
	} from '$lib/reports/solidsReport';
	import { majorAllergenLabel } from '$lib/solids/allergens';

	export let memberId: number;

	let report: SolidsChecklistReport | null = null;
	let loading = true;
	let error = '';

	let view: SolidsView = 'all';
	let filter: SolidsFilter = 'all';
	let query = '';

	// Reload when the member changes (the page also keys the component, but this
	// keeps the component correct if it is ever reused without a key).
	let lastMemberId: number | null = null;
	$: if (memberId !== lastMemberId) {
		lastMemberId = memberId;
		void load();
	}

	onMount(load);

	async function load() {
		loading = true;
		error = '';
		try {
			const [cat, sum] = await Promise.all([
				solidsAPI.catalog(),
				solidsAPI.summary(memberId),
			]);
			const catalog = [
				...(cat.data.customFoods ?? []).map((f: any) => ({
					code: undefined,
					customFoodId: f.id,
					name: f.name,
					group: f.foodGroup,
					allergens: f.allergens ?? [],
					ironRich: f.ironRich,
					minAgeMonths: undefined,
					safetyWarning: null,
				})),
				...(cat.data.foods ?? []).map((f: any) => ({
					code: f.code,
					customFoodId: undefined,
					name: f.name,
					group: f.group,
					allergens: f.allergens ?? [],
					ironRich: f.ironRich,
					minAgeMonths: f.minAgeMonths,
					safetyWarning: f.safetyWarning ?? null,
				})),
			];
			report = buildSolidsChecklistReport(catalog, sum.data.summary);
		} catch (e: any) {
			error = e?.response?.data?.error || 'Could not load the solids report.';
			report = null;
		} finally {
			loading = false;
		}
	}

	$: filtered = report ? filterChecklist(report, view, filter, query) : { tried: [], outstanding: [] };
	$: triedGroups = groupFoods(filtered.tried);
	$: outstandingGroups = groupFoods(filtered.outstanding);

	$: allergens = report?.allergens ?? null;

	function statusClass(status: string): string {
		switch (status) {
			case 'cleared': return 'bg-ok text-ok-text';
			case 'reaction_flagged': return 'bg-danger text-danger-text';
			case 'watching': return 'bg-accent-soft text-link';
			case 'in_progress': return 'bg-surface2 text-ink';
			default: return 'bg-surface2 text-ink-soft';
		}
	}

	function statusLabel(status: string): string {
		switch (status) {
			case 'not_started': return 'Not started';
			case 'watching': return 'Watching';
			case 'in_progress': return 'In progress';
			case 'cleared': return 'Cleared';
			case 'reaction_flagged': return 'Reaction';
			default: return status;
		}
	}

	function shortDate(iso: string | null): string {
		if (!iso) return '';
		const d = new Date(iso);
		if (isNaN(d.getTime())) return '';
		return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
	}
</script>

{#if loading}
	<p class="text-sm text-ink-soft py-8">Loading…</p>
{:else if error}
	<p class="text-sm text-danger-text py-8">{error}</p>
{:else if report}
	<!-- Scorecard -->
	<div class="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
		<div class="bg-surface rounded-lg border border-line-soft px-3 py-2.5">
			<p class="text-xs text-ink-soft leading-tight">Tried</p>
			<p class="text-2xl font-display font-semibold text-ink leading-tight mt-0.5">{report.triedCount}</p>
			<p class="text-[11px] text-ink-soft leading-tight mt-0.5">of {report.totalFoods} foods · {report.triedCount}/100 first-foods goal</p>
		</div>
		<div class="bg-surface rounded-lg border border-line-soft px-3 py-2.5">
			<p class="text-xs text-ink-soft leading-tight">Outstanding</p>
			<p class="text-2xl font-display font-semibold text-ink leading-tight mt-0.5">{report.outstandingCount}</p>
			<p class="text-[11px] text-ink-soft leading-tight mt-0.5">foods left to try</p>
		</div>
		<div class="bg-surface rounded-lg border border-line-soft px-3 py-2.5">
			<p class="text-xs text-ink-soft leading-tight">Major allergens</p>
			<p class="text-2xl font-display font-semibold text-ink leading-tight mt-0.5">{report.allergens.introducedCount} / 9 tried</p>
			<p class="text-[11px] text-ink-soft leading-tight mt-0.5">{report.allergens.clearedCount} cleared · {report.allergens.outstandingAllergens.length} outstanding</p>
		</div>
		<div class="bg-surface rounded-lg border border-line-soft px-3 py-2.5">
			<p class="text-xs text-ink-soft leading-tight">Iron-rich</p>
			<p class="text-2xl font-display font-semibold text-ink leading-tight mt-0.5">{report.ironTriedCount} / {report.ironTotalCount} tried</p>
			<p class="text-[11px] text-ink-soft leading-tight mt-0.5">{report.ironRichMealsLast7d} meals in last 7d</p>
		</div>
	</div>

	<!-- Major allergens: tried vs outstanding -->
	<div class="bg-surface rounded-xl shadow-sm border border-line-soft p-4 mb-4">
		<h2 class="text-lg font-display font-semibold text-ink mb-3">Major allergens — tried vs. outstanding</h2>
		<div class="grid md:grid-cols-2 gap-4">
			<div>
				<p class="text-xs font-semibold uppercase tracking-wider text-ink-soft mb-2">Tried / in progress</p>
				{#if report.allergenStates.filter((a) => a.status !== 'not_started').length === 0}
					<p class="text-sm text-ink-soft">None introduced yet.</p>
				{:else}
					<div class="space-y-1.5">
						{#each report.allergenStates.filter((a) => a.status !== 'not_started') as a (a.id)}
							<div class="flex items-center justify-between gap-2">
								<span class="text-sm text-ink">{a.label}</span>
								<span class="text-xs text-ink-soft">{a.exposureCount}/{a.targetExposures}</span>
								<span class="text-xs px-2 py-0.5 rounded-full {statusClass(a.status)}">{statusLabel(a.status)}</span>
							</div>
						{/each}
					</div>
				{/if}
			</div>
			<div>
				<p class="text-xs font-semibold uppercase tracking-wider text-ink-soft mb-2">Outstanding (not yet introduced)</p>
				{#if report.allergens.outstandingAllergens.length === 0}
					<p class="text-sm text-ink-soft">All 9 introduced.</p>
				{:else}
					<div class="flex flex-wrap gap-2">
						{#each report.allergens.outstandingAllergens as id}
							<span class="text-sm px-2.5 py-1 rounded-full bg-surface2 text-ink-soft">{majorAllergenLabel(id)}</span>
						{/each}
					</div>
				{/if}
			</div>
		</div>
	</div>

	<!-- By food group -->
	<div class="bg-surface rounded-xl shadow-sm border border-line-soft p-4 mb-4">
		<h2 class="text-lg font-display font-semibold text-ink mb-3">By food group</h2>
		<div class="space-y-2">
			{#each report.groups as g (g.group)}
				<div>
					<div class="flex items-center justify-between mb-1">
						<span class="text-sm text-ink">{g.label}</span>
						<span class="text-xs text-ink-soft">{g.triedCount} / {g.total}</span>
					</div>
					<div class="h-2 rounded-full bg-surface2 overflow-hidden">
						<div class="h-full bg-primary rounded-full" style="width: {g.total ? (g.triedCount / g.total) * 100 : 0}%"></div>
					</div>
				</div>
			{/each}
		</div>
	</div>

	<!-- Foods checklist -->
	<div class="bg-surface rounded-xl shadow-sm border border-line-soft p-4">
		<h2 class="text-lg font-display font-semibold text-ink mb-3">Foods checklist</h2>

		<div class="flex flex-wrap items-center gap-3 mb-4">
			<div class="flex bg-surface2 rounded-md p-1">
				<button type="button" on:click={() => (view = 'all')} class="{view === 'all' ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft hover:text-ink'} h-9 px-3 rounded-md text-sm font-semibold">All ({report.totalFoods})</button>
				<button type="button" on:click={() => (view = 'tried')} class="{view === 'tried' ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft hover:text-ink'} h-9 px-3 rounded-md text-sm font-semibold">Tried ({report.triedCount})</button>
				<button type="button" on:click={() => (view = 'outstanding')} class="{view === 'outstanding' ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft hover:text-ink'} h-9 px-3 rounded-md text-sm font-semibold">Outstanding ({report.outstandingCount})</button>
			</div>

			<select bind:value={filter} class="h-11 px-3 border border-line rounded-md bg-surface text-ink text-sm">
				<option value="all">All foods</option>
				<option value="allergen">Major allergens</option>
				<option value="iron">Iron-rich</option>
				<option value="reaction">Reactions</option>
				<option value="refused">Refused (retry)</option>
				{#each Object.entries(FOOD_GROUP_LABELS) as [g, label]}
					<option value={g}>{label}</option>
				{/each}
			</select>

			<input type="search" bind:value={query} placeholder="Search foods…" class="h-11 px-3 border border-line rounded-md bg-surface text-ink text-sm" />
		</div>

		{#if view === 'all'}
			<div class="grid md:grid-cols-2 gap-4">
				<div>
					<p class="text-xs font-semibold uppercase tracking-wider text-ink-soft mb-2">Tried ({filtered.tried.length})</p>
					{#each triedGroups as g (g.group)}
						<p class="text-xs text-ink-soft mt-2 mb-1">{g.label}</p>
						{#each g.foods as f (f.key)}
							<div class="flex items-center justify-between gap-2 py-1.5 border-b border-line-soft">
								<div class="min-w-0">
									<p class="text-sm text-ink truncate">{f.name}</p>
									<p class="text-xs text-ink-soft">{f.timesOffered}× · {f.lastResponse}{#if f.hasReaction} · <span class="text-danger-text">reaction</span>{/if}</p>
								</div>
								<span class="text-xs text-ink-soft shrink-0">{shortDate(f.lastTriedAt)}</span>
							</div>
						{/each}
					{/each}
					{#if filtered.tried.length === 0}<p class="text-sm text-ink-soft">Nothing tried yet.</p>{/if}
				</div>
				<div>
					<p class="text-xs font-semibold uppercase tracking-wider text-ink-soft mb-2">Outstanding ({filtered.outstanding.length})</p>
					{#each outstandingGroups as g (g.group)}
						<p class="text-xs text-ink-soft mt-2 mb-1">{g.label}</p>
						{#each g.foods as f (f.key)}
							<div class="py-1.5 border-b border-line-soft">
								<div class="flex items-center justify-between gap-2">
									<p class="text-sm text-ink truncate">{f.name}</p>
									<div class="flex items-center gap-1 shrink-0">
										{#if f.ironRich}<span class="text-xs px-1.5 py-0.5 rounded-full bg-ok text-ok-text">iron</span>{/if}
										{#if f.allergens.length}<span class="text-xs px-1.5 py-0.5 rounded-full bg-accent-soft text-link">allergen</span>{/if}
									</div>
								</div>
								<p class="text-xs text-ink-soft">from {f.minAgeMonths ?? 6}m{#if f.safetyWarning} · <span class="text-danger-text">{f.safetyWarning}</span>{/if}</p>
							</div>
						{/each}
					{/each}
					{#if filtered.outstanding.length === 0}<p class="text-sm text-ink-soft">Everything tried.</p>{/if}
				</div>
			</div>
		{:else if view === 'tried'}
			{#each triedGroups as g (g.group)}
				<p class="text-xs text-ink-soft mt-2 mb-1">{g.label}</p>
				{#each g.foods as f (f.key)}
					<div class="flex items-center justify-between gap-2 py-1.5 border-b border-line-soft">
						<div class="min-w-0">
							<p class="text-sm text-ink truncate">{f.name}</p>
							<p class="text-xs text-ink-soft">{f.timesOffered}× · {f.lastResponse}{#if f.hasReaction} · <span class="text-danger-text">reaction</span>{/if}</p>
						</div>
						<span class="text-xs text-ink-soft shrink-0">{shortDate(f.lastTriedAt)}</span>
					</div>
				{/each}
			{/each}
			{#if filtered.tried.length === 0}<p class="text-sm text-ink-soft">Nothing tried yet.</p>{/if}
		{:else}
			{#each outstandingGroups as g (g.group)}
				<p class="text-xs text-ink-soft mt-2 mb-1">{g.label}</p>
				{#each g.foods as f (f.key)}
					<div class="py-1.5 border-b border-line-soft">
						<div class="flex items-center justify-between gap-2">
							<p class="text-sm text-ink truncate">{f.name}</p>
							<div class="flex items-center gap-1 shrink-0">
								{#if f.ironRich}<span class="text-xs px-1.5 py-0.5 rounded-full bg-ok text-ok-text">iron</span>{/if}
								{#if f.allergens.length}<span class="text-xs px-1.5 py-0.5 rounded-full bg-accent-soft text-link">allergen</span>{/if}
							</div>
						</div>
						<p class="text-xs text-ink-soft">from {f.minAgeMonths ?? 6}m{#if f.safetyWarning} · <span class="text-danger-text">{f.safetyWarning}</span>{/if}</p>
					</div>
				{/each}
			{/each}
			{#if filtered.outstanding.length === 0}<p class="text-sm text-ink-soft">Everything tried.</p>{/if}
		{/if}
	</div>
{/if}