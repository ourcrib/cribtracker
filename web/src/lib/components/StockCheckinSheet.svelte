<script lang="ts">
	import { createEventDispatcher } from 'svelte';
	import LogSheet from '$lib/components/LogSheet.svelte';
	import { inventoryAPI } from '$lib/api/inventory';
	import type { CheckinPrompt, CheckinResponse } from '$lib/api/types';
	import { notify, fail } from '$lib/stores/feedback';
	import {
		billedItemFor,
		buildCheckinPayload,
		previewDeductions,
		promptKey,
		type PromptSelection,
	} from '$lib/inventory/checkin';

	export let checkin: CheckinResponse | null = null;
	export let open = false;

	const dispatch = createEventDispatcher<{ close: void; submitted: { alreadyCompleted: boolean } }>();

	let promptSelections: Record<string, PromptSelection> = {};
	let itemSelections: Record<number, number> = {};
	let saving = false;
	// When a successful submit closes the sheet, it must not count as the X
	// dismissal (which snoozes the banner's auto-open for the day).
	let suppressClose = false;
	let wasOpen = false;
	let draftFor: CheckinResponse | null = null;

	function initDraft(c: CheckinResponse) {
		const prompts: Record<string, PromptSelection> = {};
		for (const p of c.prompts ?? []) {
			prompts[promptKey(p)] = {
				missedCount: 0,
				billedItemId: p.category === 'diapers' ? billedItemFor(p) : null,
			};
		}
		const items: Record<number, number> = {};
		for (const item of c.standaloneItems ?? []) items[item.itemId] = 0;
		promptSelections = prompts;
		itemSelections = items;
		draftFor = c;
	}

	$: if (open && checkin && checkin !== draftFor) initDraft(checkin);
	$: if (!open && wasOpen) draftFor = null;
	$: {
		if (open && !wasOpen) {
			wasOpen = true;
		} else if (!open && wasOpen) {
			wasOpen = false;
			if (suppressClose) suppressClose = false;
			else dispatch('close');
		}
	}

	$: deductions = checkin
		? previewDeductions(checkin.prompts ?? [], checkin.standaloneItems ?? [], promptSelections, itemSelections)
		: [];
	$: previewText = formatPreview(deductions);
	$: allZero = !checkin || (
		(checkin.prompts ?? []).every((p) => (promptSelections[promptKey(p)]?.missedCount ?? 0) === 0) &&
		(checkin.standaloneItems ?? []).every((item) => (itemSelections[item.itemId] ?? 0) === 0)
	);
	$: windowWord = checkin?.window === 'today' ? 'today' : 'yesterday';

	function formatPreview(lines: { itemName: string; fromQty: number; toQty: number }[]): string {
		if (lines.length === 0) return '';
		const parts = lines.map((d) => `${d.fromQty - d.toQty} from ${d.itemName} (${d.fromQty} → ${d.toQty})`);
		const joined = parts.length === 1
			? parts[0]
			: `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
		return `Deducts ${joined}.`;
	}

	function selectionFor(prompt: CheckinPrompt): PromptSelection {
		return promptSelections[promptKey(prompt)] ?? {
			missedCount: 0,
			billedItemId: prompt.category === 'diapers' ? billedItemFor(prompt) : null,
		};
	}

	function setMissed(prompt: CheckinPrompt, delta: number) {
		const key = promptKey(prompt);
		const cur = selectionFor(prompt);
		const next = Math.min(1000, Math.max(0, Math.floor((cur.missedCount || 0) + delta)));
		promptSelections = { ...promptSelections, [key]: { ...cur, missedCount: next } };
	}

	function setPack(prompt: CheckinPrompt, event: Event) {
		const key = promptKey(prompt);
		const cur = selectionFor(prompt);
		const raw = Number((event.currentTarget as HTMLSelectElement).value);
		promptSelections = {
			...promptSelections,
			[key]: { ...cur, billedItemId: Number.isFinite(raw) ? raw : null },
		};
	}

	function setItemUsed(itemId: number, value: number) {
		const next = Number.isFinite(value) ? Math.max(0, value) : 0;
		itemSelections = { ...itemSelections, [itemId]: next };
	}

	function stepItem(itemId: number, delta: number) {
		const cur = Number(itemSelections[itemId]) || 0;
		setItemUsed(itemId, Math.max(0, cur + delta));
	}

	function isFractionalUnit(unit: string): boolean {
		return /(^|\s)(oz|ml|l|g|kg|lb|lbs|liter|litre|gallon|quart|pint|cup|scoop)(\s|$)/i.test((unit ?? '').trim());
	}

	function packLabel(pack: { name: string; variant: string | null; quantity: number | null }): string {
		const variant = pack.variant ? ` · ${pack.variant}` : '';
		const qty = pack.quantity === null || pack.quantity === undefined ? '' : ` (${pack.quantity})`;
		return `${pack.name}${variant}${qty}`;
	}

	async function submit() {
		if (!checkin || saving) return;
		saving = true;
		try {
			const payload = buildCheckinPayload(checkin, promptSelections, itemSelections);
			const res = await inventoryAPI.submitCheckin(payload);
			const data = res.data ?? { alreadyCompleted: false };
			if (data.alreadyCompleted) {
				notify(data.message || 'Already completed by another caregiver.');
			} else {
				notify(data.message || (data.status === 'nothing_missed' ? 'Marked as nothing missed.' : 'Catch-up saved.'));
			}
			suppressClose = true;
			open = false;
			dispatch('submitted', { alreadyCompleted: !!data.alreadyCompleted });
		} catch (err: any) {
			fail(err?.response?.data?.error || 'Could not save the check-in.');
		} finally {
			saving = false;
		}
	}
</script>

<LogSheet bind:open title="Daily stock check-in">
	{#if checkin}
		<div class="space-y-4">
			<div>
				<p class="text-base font-medium text-ink">
					Did any of these items get missed {windowWord}?
				</p>
				<p class="text-xs text-ink-soft mt-0.5">
					Add any unlogged extras for {checkin.forDate} so your stock counts stay accurate.
				</p>
			</div>

			{#each checkin.prompts ?? [] as prompt (promptKey(prompt))}
				{@const key = promptKey(prompt)}
				{@const selection = promptSelections[key] ?? {
					missedCount: 0,
					billedItemId: prompt.category === 'diapers' ? billedItemFor(prompt) : null,
				}}
				<div class="bg-surface2 rounded-xl border border-line-soft p-4" data-testid="checkin-prompt-{key}">
					<p class="font-display font-semibold text-ink">
						{prompt.subjectName} · {prompt.categoryLabel || prompt.category}
					</p>
					<p class="text-sm text-ink-soft mt-0.5">
						{prompt.loggedCount} logged {windowWord} · 7-day avg: {prompt.sevenDayAvg}
					</p>

					<div class="flex items-center gap-3 mt-3">
						<button
							type="button"
							on:click={() => setMissed(prompt, -1)}
							disabled={selection.missedCount <= 0}
							aria-label="Decrease missed count for {prompt.subjectName} {prompt.categoryLabel || prompt.category}"
							class="h-11 w-11 rounded-md border border-line-soft bg-surface text-ink text-xl font-semibold disabled:opacity-40"
						>−</button>
						<span class="min-w-[2.5rem] text-center text-xl font-display font-semibold tabular-nums text-ink" data-testid="checkin-count-{key}">
							{selection.missedCount}
						</span>
						<button
							type="button"
							on:click={() => setMissed(prompt, 1)}
							disabled={selection.missedCount >= 1000}
							aria-label="Increase missed count for {prompt.subjectName} {prompt.categoryLabel || prompt.category}"
							class="h-11 w-11 rounded-md border border-line-soft bg-surface text-ink text-xl font-semibold disabled:opacity-40"
						>+</button>
						<span class="text-sm text-ink-soft">
							missed {windowWord === 'today' ? 'today' : 'yesterday'}
						</span>
					</div>

					{#if (prompt.packs?.length ?? 0) > 1}
						<div class="mt-3">
							<label for="checkin-pack-{key}" class="block text-sm font-medium text-ink-soft mb-1">Pack used</label>
							<select
								id="checkin-pack-{key}"
								value={selection.billedItemId ?? prompt.defaultItemId ?? ''}
								on:change={(e) => setPack(prompt, e)}
								class="w-full px-3 py-2 border border-line rounded-md bg-surface text-ink"
							>
								{#each prompt.packs as pack (pack.id)}
									<option value={pack.id}>{packLabel(pack)}</option>
								{/each}
							</select>
						</div>
					{/if}
				</div>
			{/each}

			{#if (checkin.standaloneItems?.length ?? 0) > 0}
				<div>
					<p class="text-sm font-semibold text-ink mb-2">Extra items used</p>
					<div class="space-y-3">
						{#each checkin.standaloneItems as item (item.itemId)}
							{@const used = itemSelections[item.itemId] ?? 0}
							<div class="bg-surface2 rounded-xl border border-line-soft p-4" data-testid="checkin-item-{item.itemId}">
								<div class="flex items-start justify-between gap-3">
									<div class="min-w-0">
										<p class="font-medium text-ink">
											{item.name}{#if item.variant}<span class="text-ink-soft"> · {item.variant}</span>{/if}
										</p>
										<p class="text-xs text-ink-soft mt-0.5">
											{item.quantity} {item.unit} on hand
										</p>
									</div>
								</div>
								<div class="flex flex-wrap items-center gap-3 mt-3">
									<button
										type="button"
										on:click={() => stepItem(item.itemId, -1)}
										disabled={used <= 0}
										aria-label="Decrease used {item.name}"
										class="h-11 w-11 rounded-md border border-line-soft bg-surface text-ink text-xl font-semibold disabled:opacity-40"
									>−</button>
									<span class="min-w-[2.5rem] text-center text-xl font-display font-semibold tabular-nums text-ink">
										{used}
									</span>
									<button
										type="button"
										on:click={() => stepItem(item.itemId, 1)}
										aria-label="Increase used {item.name}"
										class="h-11 w-11 rounded-md border border-line-soft bg-surface text-ink text-xl font-semibold"
									>+</button>
									{#if isFractionalUnit(item.unit)}
										<label class="flex items-center gap-1.5 text-sm text-ink-soft">
											<input
												type="number"
												min="0"
												step="0.1"
												inputmode="decimal"
												value={used}
												on:input={(e) => setItemUsed(item.itemId, Number(e.currentTarget.value))}
												aria-label="Used {item.name} in {item.unit}"
												class="w-24 px-3 py-2 border border-line rounded-md bg-surface text-ink"
											/>
											{item.unit}
										</label>
									{:else}
										<span class="text-sm text-ink-soft">{item.unit}</span>
									{/if}
								</div>
							</div>
						{/each}
					</div>
				</div>
			{/if}

			{#if previewText}
				<p class="text-sm font-medium text-accent bg-accent-soft rounded-md px-3 py-2" data-testid="checkin-preview" role="status">
					{previewText}
				</p>
			{/if}

			<button
				type="button"
				on:click={submit}
				disabled={saving}
				data-testid="checkin-submit"
				class="w-full h-11 rounded-md bg-primary text-on-primary font-semibold disabled:opacity-50"
			>
				{saving ? 'Saving…' : allZero ? 'Nothing missed' : 'Save estimate'}
			</button>

			<a
				href="/settings?tab=family#daily-stock-checkin"
				data-testid="checkin-settings-link"
				on:click={() => {
					suppressClose = true;
					open = false;
				}}
				class="flex items-center justify-center w-full h-9 rounded-md bg-surface2 text-ink-soft text-sm font-semibold"
			>Edit check-in settings →</a>
		</div>
	{:else}
		<p class="text-sm text-ink-soft">No check-in information available.</p>
	{/if}
</LogSheet>
