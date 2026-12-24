<script lang="ts">
	import { createEventDispatcher } from 'svelte';

	export let window: 'yesterday' | 'today' = 'yesterday';
	export let forDate = '';
	export let promptCount = 0;

	const dispatch = createEventDispatcher<{ open: void }>();
</script>

<div
	class="bg-surface rounded-xl shadow-sm border border-line-soft p-4 mb-4 flex flex-wrap items-center justify-between gap-3"
	data-testid="stock-checkin-banner"
>
	<div class="min-w-0">
		<p class="font-display font-semibold text-ink">Daily stock check-in</p>
		<p class="text-sm text-ink-soft">
			{#if promptCount > 0}
				Review {window === 'today' ? "today's" : "yesterday's"} stock use for {forDate}.
			{:else}
				Mark the daily stock check-in complete{forDate ? ` for ${forDate}` : ''}.
			{/if}
		</p>
	</div>
	<div class="flex items-center gap-2 shrink-0">
		<a
			href="/settings?tab=family#daily-stock-checkin"
			class="h-9 px-4 rounded-md bg-surface2 text-ink-soft text-sm font-semibold inline-flex items-center"
		>Settings</a>
		<button
			type="button"
			on:click={() => dispatch('open')}
			data-testid="stock-checkin-open"
			class="h-9 px-4 rounded-md bg-primary text-on-primary text-sm font-semibold shrink-0"
		>Check in</button>
	</div>
</div>
