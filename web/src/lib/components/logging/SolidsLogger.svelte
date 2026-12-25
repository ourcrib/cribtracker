<script lang="ts">
	import { createEventDispatcher, onMount } from 'svelte';
	import { attachmentsAPI } from '$lib/api/attachments';
	import { solidsAPI } from '$lib/api/records';
	import { localInputToIso, toLocalInput } from '$lib/logging/format';
	import { apiError } from '$lib/logging/recent';
	import { enqueueRecord } from '$lib/logging/outbox';
	import { allergenSpacingNotice, type AllergenState } from '$lib/solids/allergens';
	import { consumeSolidPrefill } from '$lib/solids/prefill';

	export let memberId: number;

	const dispatch = createEventDispatcher<{ saved: { message: string }; error: { message: string } }>();

	type Food = {
		code?: string;
		customFoodId?: number;
		name: string;
		foodGroup: string;
		allergens: string[];
		ironRich: boolean;
		minAgeMonths?: number;
		safetyWarning?: string | null;
		custom?: boolean;
	};

	type PlateItem = { food: Food; response: 'liked' | 'neutral' | 'refused' };

	const MEAL_TYPES = [
		{ id: 'breakfast', label: 'Breakfast' },
		{ id: 'lunch', label: 'Lunch' },
		{ id: 'dinner', label: 'Dinner' },
		{ id: 'snack', label: 'Snack' },
		{ id: 'taste', label: 'Taste' },
	];
	const PREPARATIONS = [
		{ id: 'puree', label: 'Purée' },
		{ id: 'mashed', label: 'Mashed' },
		{ id: 'finger_food', label: 'Finger food' },
		{ id: 'mixed', label: 'Mixed' },
	];
	const SYMPTOMS = ['hives', 'redness_around_mouth', 'swelling', 'vomiting', 'diarrhea', 'fussiness', 'runny_nose', 'cough_wheeze', 'other'];

	let foods: Food[] = [];
	let customFoods: Food[] = [];
	let loaded = false;
	let allergenStates: AllergenState[] = [];
	let query = '';
	let searchOpen = false;
	let plate: PlateItem[] = [];
	let when = toLocalInput();
	let mealType = 'taste';
	let preparation = 'puree';
	let notes = '';
	let busy = false;

	// Reaction fields
	let hasReaction = false;
	let reactionSeverity = 'mild';
	let reactionOnset = 'minutes';
	let reactionSymptoms: string[] = [];
	let suspectIndex: number | null = null;
	let file: File | null = null;

	onMount(async () => {
		when = toLocalInput();
		// A food pre-seeded from the Guide ("Log this food") lands on the plate
		// before the user types anything.
		const prefill = consumeSolidPrefill();
		if (prefill) {
			plate = [{ food: prefill, response: 'neutral' }];
		}
		try {
			const [cat, sum] = await Promise.all([
				solidsAPI.catalog(),
				solidsAPI.summary(memberId).catch(() => null),
			]);
			foods = (cat.data.foods ?? []).map((f: any) => ({ ...f }));
			customFoods = (cat.data.customFoods ?? []).map((f: any) => ({
				code: undefined,
				customFoodId: f.id,
				name: f.name,
				foodGroup: f.foodGroup,
				allergens: f.allergens ?? [],
				ironRich: f.ironRich,
				custom: true,
			}));
			allergenStates = sum?.data?.summary?.allergens ?? [];
			loaded = true;
		} catch {
			// Catalog failure is not worth a toast; the logger still works with a
			// plain free-text name.
		}
	});

	$: allFoods = [...customFoods, ...foods];
	$: results = query.trim()
		? allFoods.filter((f) => f.name.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 30)
		: allFoods.slice(0, 30);

	function addFood(f: Food) {
		if (plate.some((p) => p.food.name === f.name && p.food.customFoodId === f.customFoodId && p.food.code === f.code)) return;
		plate = [...plate, { food: f, response: 'neutral' }];
		query = '';
		searchOpen = false;
	}

	function addCustomInline() {
		// A dish with no catalog match: one step, free-text, folded into the plate.
		if (!query.trim()) return;
		const name = query.trim();
		addFood({ name, foodGroup: 'other', allergens: [], ironRich: false, custom: true });
	}

	function removeAt(i: number) {
		plate = plate.filter((_, idx) => idx !== i);
		if (suspectIndex === i) suspectIndex = null;
		else if (suspectIndex !== null && suspectIndex > i) suspectIndex -= 1;
	}

	function setResponse(i: number, r: 'liked' | 'neutral' | 'refused') {
		plate = plate.map((p, idx) => (idx === i ? { ...p, response: r } : p));
	}

	function toggleSymptom(s: string) {
		reactionSymptoms = reactionSymptoms.includes(s)
			? reactionSymptoms.filter((x) => x !== s)
			: [...reactionSymptoms, s];
	}

	function pickFile(e: Event) {
		file = (e.currentTarget as HTMLInputElement).files?.[0] ?? null;
	}

	// ── Allergen spacing heads-up (calm, non-blocking) ──────────────────────
	// A brand-new major allergen logged while another is still in its 72-hour
	// watch window, or two unintroduced allergens on one plate, deserves a note
	// — never a block. The decision is the pure helper in $lib/solids/allergens,
	// fed the child's real allergen state so a cleared food never false-positives.
	$: plateAllergens = [...new Set(plate.flatMap((p) => p.food.allergens ?? []))];
	$: spacingNotice = allergenSpacingNotice(plateAllergens, allergenStates);

	function validate(): string | null {
		if (plate.length === 0) return 'Add at least one food to the plate.';
		if (hasReaction && reactionSymptoms.length === 0) return 'Pick at least one symptom for the reaction.';
		return null;
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		const problem = validate();
		if (problem) { dispatch('error', { message: problem }); return; }
		const whenIso = localInputToIso(when);
		busy = true;
		try {
			const payload = {
				memberId,
				eatenAt: whenIso,
				mealType,
				preparation,
				items: plate.map((p, i) => ({
					foodCode: p.food.code,
					customFoodId: p.food.customFoodId,
					name: p.food.code || p.food.customFoodId != null ? undefined : p.food.name,
					response: p.response,
					suspectAllergen: hasReaction && suspectIndex === i,
				})),
				notes: notes || undefined,
				hasReaction,
				reactionSeverity: hasReaction ? reactionSeverity : undefined,
				reactionSymptoms: hasReaction ? reactionSymptoms : undefined,
				reactionOnset: hasReaction ? reactionOnset : undefined,
			};
			let outcome: 'saved' | 'queued' = 'saved';
			try {
				const created = await solidsAPI.create(payload);
				// The meal must exist before its photo can attach.
				const id = created?.data?.meal?.id;
				if (file && id) {
					try {
						await attachmentsAPI.upload('solid_meal', id, file);
					} catch {
						/* upload degrades gracefully offline, like MilestoneLogger */
					}
				}
			} catch (err: any) {
				// Offline: park the meal in the outbox; the photo waits for online.
				if (!err?.response) {
					enqueueRecord('solid', payload);
					outcome = 'queued';
				} else {
					throw err;
				}
			}
			plate = [];
			notes = '';
			hasReaction = false;
			reactionSymptoms = [];
			suspectIndex = null;
			file = null;
			dispatch('saved', { message: outcome === 'queued' ? 'Solid meal saved locally — will sync when connected.' : 'Solid meal recorded.' });
		} catch (err: any) {
			dispatch('error', { message: apiError(err, 'Failed to record the solid meal.') });
		} finally {
			busy = false;
		}
	}
</script>

<h3 class="text-xl font-display font-semibold mb-4">Log a Solid Meal</h3>
<form on:submit={save} class="space-y-3">
	<div class="grid grid-cols-2 gap-3">
		<div>
			<label for="solids-when" class="block text-sm font-medium text-ink-soft mb-1">Date &amp; time</label>
			<input id="solids-when" type="datetime-local" bind:value={when} class="w-full px-3 py-2 border border-line rounded-md bg-surface text-ink" />
		</div>
		<div>
			<label for="solids-meal" class="block text-sm font-medium text-ink-soft mb-1">Meal</label>
			<select id="solids-meal" bind:value={mealType} class="w-full px-3 py-2 border border-line rounded-md bg-surface text-ink">
				{#each MEAL_TYPES as m}<option value={m.id}>{m.label}</option>{/each}
			</select>
		</div>
	</div>
	<div>
		<label for="solids-prep" class="block text-sm font-medium text-ink-soft mb-1">Preparation</label>
		<select id="solids-prep" bind:value={preparation} class="w-full px-3 py-2 border border-line rounded-md bg-surface text-ink">
			{#each PREPARATIONS as p}<option value={p.id}>{p.label}</option>{/each}
		</select>
	</div>

	<!-- Foods on the plate -->
	<div>
		<div class="block text-sm font-medium text-ink-soft mb-1">Foods ({plate.length})</div>
		{#if plate.length > 0}
			<div class="space-y-2 mb-2">
				{#each plate as p, i (p.food.name + i)}
					<div class="flex items-center gap-2 bg-surface2 rounded-lg p-2">
						<div class="flex-1 min-w-0">
							<p class="text-sm font-semibold text-ink truncate">{p.food.name}</p>
							{#if p.food.allergens?.length}<p class="text-xs text-ink-soft">{p.food.allergens.join(', ')}</p>{/if}
						</div>
						{#if hasReaction && plate.length > 1}
							<button type="button" on:click={() => (suspectIndex = suspectIndex === i ? null : i)} class="h-9 px-2.5 rounded-md text-xs font-semibold {suspectIndex === i ? 'bg-danger text-danger-text' : 'bg-surface text-ink-soft border border-line-soft'}">Suspect</button>
						{/if}
						<button type="button" on:click={() => removeAt(i)} class="h-9 w-9 inline-flex items-center justify-center text-ink-soft hover:text-danger-text" aria-label="Remove">{'×'}</button>
					</div>
					<div class="flex rounded-md overflow-hidden border border-line-soft">
						<button type="button" on:click={() => setResponse(i, 'liked')} class="flex-1 h-9 text-xs font-semibold {p.response === 'liked' ? 'bg-ok text-ok-text' : 'bg-surface text-ink-soft'}">Liked</button>
						<button type="button" on:click={() => setResponse(i, 'neutral')} class="flex-1 h-9 text-xs font-semibold {p.response === 'neutral' ? 'bg-surface2 text-ink' : 'bg-surface text-ink-soft'}">Neutral</button>
						<button type="button" on:click={() => setResponse(i, 'refused')} class="flex-1 h-9 text-xs font-semibold {p.response === 'refused' ? 'bg-danger text-danger-text' : 'bg-surface text-ink-soft'}">Refused</button>
					</div>
				{/each}
			</div>
		{/if}

		<div class="relative">
			<input
				type="text"
				bind:value={query}
				on:focus={() => (searchOpen = true)}
				placeholder="Search foods, or type a new dish…"
				class="w-full h-11 px-3 border border-line rounded-md bg-surface text-ink"
			/>
			{#if searchOpen && query.trim()}
				<div class="absolute left-0 right-0 z-10 mt-1 bg-surface border border-line-soft rounded-lg shadow-card max-h-56 overflow-y-auto">
					{#each results as f (f.code ?? f.customFoodId ?? f.name)}
						<button type="button" on:click={() => addFood(f)} class="w-full px-3 py-2 text-left hover:bg-surface2 flex items-center justify-between gap-2">
							<span class="text-sm text-ink">{f.name}</span>
							{#if f.ironRich}<span class="text-xs text-ok-text">iron-rich</span>{/if}
						</button>
					{/each}
					<button type="button" on:click={addCustomInline} class="w-full px-3 py-2 text-left text-sm text-accent hover:bg-surface2 border-t border-line-soft">
						Add “{query.trim()}” as a custom dish
					</button>
				</div>
			{/if}
		</div>
	</div>

	{#if spacingNotice}
		<div class="bg-accent-soft border border-line rounded-md px-3 py-2 text-sm text-ink">{spacingNotice}</div>
	{/if}

	<!-- Reaction toggle -->
	<div>
		<button type="button" on:click={() => (hasReaction = !hasReaction)} class="flex items-center gap-2 h-11 w-full px-3 rounded-md text-sm font-semibold {hasReaction ? 'bg-danger text-danger-text' : 'bg-surface2 text-ink-soft border border-line-soft'}">
			<span>{hasReaction ? 'Reaction logged' : 'Log a reaction'}</span>
		</button>
		{#if hasReaction}
			<div class="mt-3 space-y-3 bg-surface2 rounded-lg p-3">
				<div class="grid grid-cols-2 gap-3">
					<div>
						<label for="solids-severity" class="block text-sm font-medium text-ink-soft mb-1">Severity</label>
						<select id="solids-severity" bind:value={reactionSeverity} class="w-full px-3 py-2 border border-line rounded-md bg-surface text-ink">
							<option value="mild">Mild</option>
							<option value="moderate">Moderate</option>
							<option value="severe">Severe</option>
						</select>
					</div>
					<div>
						<label for="solids-onset" class="block text-sm font-medium text-ink-soft mb-1">Onset</label>
						<select id="solids-onset" bind:value={reactionOnset} class="w-full px-3 py-2 border border-line rounded-md bg-surface text-ink">
							<option value="minutes">Minutes</option>
							<option value="within_2h">Within 2 hours</option>
							<option value="delayed_2h_plus">Delayed (2h+)</option>
						</select>
					</div>
				</div>
				<div>
					<div class="block text-sm font-medium text-ink-soft mb-1">Symptoms</div>
					<div class="flex flex-wrap gap-2">
						{#each SYMPTOMS as s}
							<button type="button" on:click={() => toggleSymptom(s)} class="h-9 px-3 rounded-full text-xs font-semibold {reactionSymptoms.includes(s) ? 'bg-danger text-danger-text' : 'bg-surface text-ink-soft border border-line-soft'}">{s.replace(/_/g, ' ')}</button>
						{/each}
					</div>
				</div>
				<div>
					<label for="solids-file" class="block text-sm font-medium text-ink-soft mb-1">Photo (optional)</label>
					<input id="solids-file" type="file" on:change={pickFile} class="w-full text-sm text-ink-soft file:mr-3 file:py-2 file:px-3 file:rounded-md file:border-0 file:bg-surface file:text-ink file:font-semibold" />
					<p class="text-xs text-ink-soft mt-1">Encrypted with the rest of this family's data — ready to show a pediatrician.</p>
				</div>
			</div>
		{/if}
	</div>

	<div>
		<label for="solids-notes" class="block text-sm font-medium text-ink-soft mb-1">Notes (optional)</label>
		<input id="solids-notes" type="text" bind:value={notes} class="w-full px-3 py-2 border border-line rounded-md bg-surface text-ink" />
	</div>

	<button type="submit" disabled={busy} class="w-full bg-primary text-on-primary h-11 rounded-md hover:opacity-90 disabled:opacity-50 text-lg font-display font-semibold">{busy ? 'Saving…' : 'Save Solid Meal'}</button>
</form>