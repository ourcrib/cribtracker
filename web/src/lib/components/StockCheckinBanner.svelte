<script lang="ts">
	import { createEventDispatcher } from 'svelte';

	export let window: 'yesterday' | 'today' = 'yesterday';
	export let forDate = '';

	const dispatch = createEventDispatcher<{ open: void }>();
</script>

<div
	class="bg-surface rounded-xl shadow-sm border border-line-soft p-4 mb-4 flex flex-wrap items-center justify-between gap-3"
	data-testid="stock-checkin-banner"
>
	<div class="min-w-0">
		<p class="font-display font-semibold text-ink">
			Did any items get missed {window === 'today' ? 'today' : 'yesterday'}?
		</p>
		<p class="text-sm text-ink-soft">
			Quick stock check-in{forDate ? ` for ${forDate}` : ''} — add anything that went unlogged.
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
