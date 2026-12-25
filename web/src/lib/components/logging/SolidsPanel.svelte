<script lang="ts">
	import { createEventDispatcher } from 'svelte';
	import { solidsAPI } from '$lib/api/records';
	import { attachmentsAPI } from '$lib/api/attachments';
	import { MAJOR_ALLERGENS, majorAllergenLabel } from '$lib/solids/allergens';
	import { prefillSolid } from '$lib/solids/prefill';
	import AttachmentPreview from '$lib/components/AttachmentPreview.svelte';
	import type { AttachmentMeta } from '$lib/api/types';

	export let memberId: number;
	/** The loaded meal list length, so the panel refreshes after a log/delete. */
	export let mealCount = 0;

	const dispatch = createEventDispatcher<{ log: { kind: string }; changed: void }>();

	type Tab = 'overview' | 'tried' | 'guide';
	let tab: Tab = 'overview';
	let summary: any = null;
	let catalog: any = null;
	let loaded = false;
	let guideQuery = '';
	let guideFilter = 'all';
	let ageBand: '6m' | '9m' | '12m' = '6m';
	let expandedFood: string | null = null;

	// Custom food creation
	let showCustomForm = false;
	let customName = '';
	let customGroup = 'other';
	let customAllergens: string[] = [];
	let customIronRich = false;
	let customBusy = false;

	// Reaction attachments, keyed by meal id.
	let reactionAttachments: Record<number, AttachmentMeta[]> = {};

	// Refresh whenever the member or the meal list changes, so a log/delete or a
	// member switch re-derives the summary instead of showing stale numbers.
	let lastKey = '';
	$: {
		const key = `${memberId}:${mealCount}`;
		if (key !== lastKey) {
			lastKey = key;
			void refresh();
		}
	}

	async function refresh() {
		try {
			const [s, c] = await Promise.all([
				solidsAPI.summary(memberId),
				solidsAPI.catalog(),
			]);
			summary = s.data.summary;
			catalog = c.data;
			loaded = true;
			await loadReactionAttachments();
		} catch {
			/* panel degrades to empty */
		}
	}

	async function loadReactionAttachments() {
		const reactions = summary?.reactions ?? [];
		const next: Record<number, AttachmentMeta[]> = {};
		await Promise.all(reactions.map(async (r: any) => {
			try {
				const res = await attachmentsAPI.list('solid_meal', r.id);
				next[r.id] = res.data.attachments ?? [];
			} catch {
				next[r.id] = [];
			}
		}));
		reactionAttachments = next;
	}

	$: progress = summary?.progress ?? { triedCount: 0, goal: 100, byGroup: {}, ironRichMealsLast7d: 0, totalMeals: 0 };
	$: allergens = summary?.allergens ?? [];
	$: suggestions = summary?.suggestions ?? [];
	$: triedFoods = summary?.triedFoods ?? [];
	$: reactions = summary?.reactions ?? [];

	$: foods = catalog?.foods ?? [];
	$: customFoods = catalog?.customFoods ?? [];
	$: allFoods = [...customFoods.map((f: any) => ({ ...f, custom: true })), ...foods.map((f: any) => ({ ...f, custom: false }))];

	$: guideResults = (() => {
		const q = guideQuery.trim().toLowerCase();
		let list = allFoods.filter((f: any) => (q ? f.name.toLowerCase().includes(q) : true));
		if (guideFilter === 'allergen') list = list.filter((f: any) => (f.allergens ?? []).length > 0);
		else if (guideFilter === 'iron') list = list.filter((f: any) => f.ironRich);
		else if (guideFilter === 'not_tried') list = list.filter((f: any) => !triedFoods.some((t: any) => t.foodCode === f.code || t.name === f.name));
		else if (guideFilter === 'tried') list = list.filter((f: any) => triedFoods.some((t: any) => t.foodCode === f.code || t.name === f.name));
		else if (guideFilter !== 'all') list = list.filter((f: any) => f.group === guideFilter);
		return list.slice(0, 60);
	})();

	function statusLabel(a: any): string {
		switch (a.status) {
			case 'not_started': return 'Not started';
			case 'watching': return 'Watching';
			case 'in_progress': return 'In progress';
			case 'cleared': return 'Cleared';
			case 'reaction_flagged': return 'Reaction';
			default: return a.status;
		}
	}

	function statusClass(a: any): string {
		switch (a.status) {
			case 'cleared': return 'bg-ok text-ok-text';
			case 'reaction_flagged': return 'bg-danger text-danger-text';
			case 'watching': return 'bg-accent-soft text-link';
			case 'in_progress': return 'bg-surface2 text-ink';
			default: return 'bg-surface2 text-ink-soft';
		}
	}

	function logFood(f: any) {
		prefillSolid({
			code: f.code,
			customFoodId: f.customFoodId,
			name: f.name,
			foodGroup: f.group ?? f.foodGroup ?? 'other',
			allergens: f.allergens ?? [],
			ironRich: !!f.ironRich,
		});
		dispatch('log', { kind: 'solids' });
	}

	function itemNames(r: any): string {
		return (r.items ?? []).map((i: any) => i.name).join(', ');
	}

	function servingFor(f: any): { mash: string; finger?: string } | null {
		return f.serving?.[ageBand] ?? null;
	}

	function toggleCustomAllergen(a: string) {
		customAllergens = customAllergens.includes(a)
			? customAllergens.filter((x) => x !== a)
			: [...customAllergens, a];
	}

	async function saveCustomFood() {
		if (!customName.trim()) return;
		customBusy = true;
		try {
			await solidsAPI.createFood({
				name: customName.trim(),
				foodGroup: customGroup,
				allergens: customAllergens,
				ironRich: customIronRich,
			});
			customName = '';
			customAllergens = [];
			customIronRich = false;
			showCustomForm = false;
			await refresh();
		} catch {
			/* toast handled by caller if needed */
		} finally {
			customBusy = false;
		}
	}
</script>

<div class="bg-surface rounded-xl shadow-sm border border-line-soft p-4">
	<div class="flex items-center gap-3 mb-4">
		<h3 class="text-lg font-display font-semibold">Solids &amp; Allergens</h3>
		<div class="flex bg-surface2 rounded-md p-1">
			<button type="button" on:click={() => (tab = 'overview')} class="{tab === 'overview' ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft hover:text-ink'} h-9 px-3 rounded-md text-sm font-semibold transition-colors">Overview</button>
			<button type="button" on:click={() => (tab = 'tried')} class="{tab === 'tried' ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft hover:text-ink'} h-9 px-3 rounded-md text-sm font-semibold transition-colors">Tried</button>
			<button type="button" on:click={() => (tab = 'guide')} class="{tab === 'guide' ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft hover:text-ink'} h-9 px-3 rounded-md text-sm font-semibold transition-colors">Guide</button>
		</div>
		<a href="/reports?tab=solids&memberId={memberId}" class="ml-auto text-sm font-semibold text-link hover:underline">Full report &rarr;</a>
	</div>

	{#if !loaded}
		<p class="text-sm text-ink-soft">Loading…</p>
	{:else if tab === 'overview'}
		<!-- First-foods progress -->
		<div class="mb-4">
			<div class="flex items-center justify-between mb-1">
				<span class="text-sm font-semibold text-ink">{progress.triedCount} / {progress.goal} first foods tried</span>
				<span class="text-xs text-ink-soft">{Object.keys(progress.byGroup ?? {}).length} food groups · {progress.ironRichMealsLast7d} iron-rich meals this week</span>
			</div>
			<div class="h-2 rounded-full bg-surface2 overflow-hidden">
				<div class="h-full bg-primary rounded-full" style="width: {Math.min(100, (progress.triedCount / progress.goal) * 100)}%"></div>
			</div>
		</div>

		<!-- 9 major allergens -->
		<div class="mb-4">
			<p class="text-sm font-semibold text-ink mb-2">Major allergens</p>
			<div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
				{#each allergens as a (a.id)}
					<div class="rounded-lg border border-line-soft p-2">
						<div class="flex items-center justify-between gap-1">
							<span class="text-sm font-semibold text-ink">{a.label}</span>
							<span class="text-xs px-2 py-0.5 rounded-full {statusClass(a)}">{statusLabel(a)}</span>
						</div>
						<p class="text-xs text-ink-soft mt-1">{a.exposureCount}/{a.targetExposures} exposures{#if a.dueRepeat} · due repeat{/if}</p>
					</div>
				{/each}
			</div>
		</div>

		<!-- What to offer next -->
		{#if suggestions.length}
			<div>
				<p class="text-sm font-semibold text-ink mb-2">What to offer next</p>
				<div class="space-y-2">
					{#each suggestions as s (s.kind + s.label)}
						<div class="flex items-center justify-between gap-3 bg-surface2 rounded-lg px-3 py-2">
							<div class="min-w-0">
								<p class="text-sm font-semibold text-ink truncate">{s.label}</p>
								{#if s.detail}<p class="text-xs text-ink-soft">{s.detail}</p>{/if}
							</div>
							<button type="button" on:click={() => dispatch('log', { kind: 'solids' })} class="h-9 px-3 rounded-md bg-primary text-on-primary text-sm font-semibold shrink-0">Log</button>
						</div>
					{/each}
				</div>
			</div>
		{:else}
			<p class="text-sm text-ink-soft">Log a solid meal to start tracking first foods and allergens.</p>
		{/if}
	{:else if tab === 'tried'}
		{#if triedFoods.length === 0}
			<p class="text-sm text-ink-soft">No foods tried yet.</p>
		{:else}
			<div class="space-y-2">
				{#each triedFoods as t (t.key)}
					<div class="flex items-center justify-between gap-3 rounded-lg border border-line-soft p-2">
						<div class="min-w-0">
							<p class="text-sm font-semibold text-ink truncate">{t.name}</p>
							<p class="text-xs text-ink-soft">{t.timesOffered}× · last {t.lastResponse}{#if t.hasReaction} · <span class="text-danger-text">reaction</span>{/if}</p>
						</div>
						{#if t.allergens?.length}<span class="text-xs text-ink-soft shrink-0">{t.allergens.join(', ')}</span>{/if}
					</div>
				{/each}
			</div>
		{/if}

		{#if reactions.length}
			<div class="mt-4">
				<p class="text-sm font-semibold text-ink mb-2">Reaction log</p>
				<div class="space-y-2">
					{#each reactions as r (r.id)}
						<div class="rounded-lg border border-danger-line bg-surface p-3">
							<p class="text-sm font-semibold text-danger-text">{r.severity} · {r.onset}</p>
							<p class="text-xs text-ink-soft">{itemNames(r)}</p>
							<p class="text-xs text-ink-soft mt-1">{new Date(r.eatenAt).toLocaleString()}</p>
							{#if r.symptoms?.length}<p class="text-xs text-ink-soft mt-1">{r.symptoms.join(', ')}</p>{/if}
							{#if r.notes}<p class="text-xs text-ink-soft mt-1">{r.notes}</p>{/if}
							{#if (reactionAttachments[r.id] ?? []).length}
								<div class="mt-2 flex flex-wrap gap-1.5">
									{#each reactionAttachments[r.id] as a (a.id)}
										<AttachmentPreview attachment={a} variant="thumb" attachments={reactionAttachments[r.id]} />
									{/each}
								</div>
							{/if}
						</div>
					{/each}
				</div>
			</div>
		{/if}
	{:else}
		<!-- Guide -->
		<div class="flex items-center gap-3 mb-3">
			<input type="text" bind:value={guideQuery} placeholder="Search foods…" class="flex-1 h-11 px-3 border border-line rounded-md bg-surface text-ink" />
			<select bind:value={guideFilter} class="h-11 px-3 border border-line rounded-md bg-surface text-ink">
				<option value="all">All foods</option>
				<option value="not_tried">Not tried yet</option>
				<option value="tried">Tried</option>
				<option value="allergen">Major allergens</option>
				<option value="iron">Iron-rich</option>
				<option value="fruit">Fruit</option>
				<option value="vegetable">Vegetable</option>
				<option value="grain">Grain</option>
				<option value="protein">Protein</option>
				<option value="dairy">Dairy</option>
				<option value="legume">Legume</option>
				<option value="nut_seed">Nut &amp; seed</option>
				<option value="herb_spice">Herb &amp; spice</option>
				<option value="other">Other</option>
			</select>
		</div>

		<!-- Add a household custom food -->
		<div class="mb-3">
			<button type="button" on:click={() => (showCustomForm = !showCustomForm)} class="h-9 px-3 rounded-md bg-surface2 text-ink-soft text-sm font-semibold hover:text-ink">+ Add a custom food</button>
			{#if showCustomForm}
				<div class="mt-2 bg-surface2 rounded-lg p-3 space-y-3">
					<div>
						<label for="custom-food-name" class="block text-sm font-medium text-ink-soft mb-1">Name</label>
						<input id="custom-food-name" type="text" bind:value={customName} class="w-full h-11 px-3 border border-line rounded-md bg-surface text-ink" placeholder="Grandma's lentil stew" />
					</div>
					<div>
						<label for="custom-food-group" class="block text-sm font-medium text-ink-soft mb-1">Food group</label>
						<select id="custom-food-group" bind:value={customGroup} class="w-full px-3 py-2 border border-line rounded-md bg-surface text-ink">
							<option value="fruit">Fruit</option>
							<option value="vegetable">Vegetable</option>
							<option value="grain">Grain</option>
							<option value="protein">Protein</option>
							<option value="dairy">Dairy</option>
							<option value="legume">Legume</option>
							<option value="nut_seed">Nut &amp; seed</option>
							<option value="herb_spice">Herb &amp; spice</option>
							<option value="other">Other</option>
						</select>
					</div>
					<div>
						<div class="block text-sm font-medium text-ink-soft mb-1">Allergens</div>
						<div class="flex flex-wrap gap-2">
							{#each MAJOR_ALLERGENS as a}
								<button type="button" on:click={() => toggleCustomAllergen(a)} class="h-9 px-3 rounded-full text-xs font-semibold {customAllergens.includes(a) ? 'bg-accent text-on-accent' : 'bg-surface text-ink-soft border border-line-soft'}">{majorAllergenLabel(a)}</button>
							{/each}
						</div>
					</div>
					<label class="flex items-center gap-2 text-sm font-medium text-ink-soft">
						<input type="checkbox" bind:checked={customIronRich} class="w-4 h-4" /> Iron-rich
					</label>
					<button type="button" on:click={saveCustomFood} disabled={customBusy || !customName.trim()} class="h-11 w-full rounded-md bg-primary text-on-primary text-sm font-semibold disabled:opacity-50">{customBusy ? 'Saving…' : 'Save food'}</button>
				</div>
			{/if}
		</div>

		<!-- Age band toggle for serving guidance -->
		<div class="flex bg-surface2 rounded-md p-1 mb-3 w-fit">
			<button type="button" on:click={() => (ageBand = '6m')} class="{ageBand === '6m' ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft hover:text-ink'} h-9 px-3 rounded-md text-sm font-semibold">6+ mo</button>
			<button type="button" on:click={() => (ageBand = '9m')} class="{ageBand === '9m' ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft hover:text-ink'} h-9 px-3 rounded-md text-sm font-semibold">9+ mo</button>
			<button type="button" on:click={() => (ageBand = '12m')} class="{ageBand === '12m' ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft hover:text-ink'} h-9 px-3 rounded-md text-sm font-semibold">12+ mo</button>
		</div>

		<div class="space-y-2">
			{#each guideResults as f (f.code ?? f.customFoodId ?? f.name)}
				{@const serving = servingFor(f)}
				<div class="rounded-lg border border-line-soft p-3">
					<div class="flex items-center justify-between gap-2">
						<p class="text-sm font-semibold text-ink">{f.name}</p>
						<div class="flex items-center gap-1 shrink-0">
							{#if f.ironRich}<span class="text-xs px-2 py-0.5 rounded-full bg-ok text-ok-text">iron-rich</span>{/if}
							{#if (f.allergens ?? []).length}<span class="text-xs px-2 py-0.5 rounded-full bg-accent-soft text-link">allergen</span>{/if}
						</div>
					</div>
					<p class="text-xs text-ink-soft mt-1">{f.group} · from {f.minAgeMonths ?? 6} months</p>
					{#if f.safetyWarning}<p class="text-xs text-danger-text mt-1">{f.safetyWarning}</p>{/if}
					{#if serving}
						<div class="mt-2 text-xs text-ink-soft space-y-1">
							<p><span class="font-semibold text-ink">Purée / mash:</span> {serving.mash}</p>
							{#if serving.finger}<p><span class="font-semibold text-ink">Finger food:</span> {serving.finger}</p>{/if}
						</div>
					{/if}
					<button type="button" on:click={() => logFood(f)} class="mt-2 h-11 w-full rounded-md bg-primary text-on-primary text-sm font-semibold">Log this food</button>
				</div>
			{/each}
		</div>
	{/if}
</div>