<script lang="ts">
	import type { InventoryItem } from '$lib/api/types';
	import { zonedOptions } from '$lib/logging/format';

	export let item: InventoryItem;

	function dateLabel(iso: string | null): string {
		if (!iso) return 'not set';
		return new Date(iso).toLocaleDateString(undefined, zonedOptions({ year: 'numeric', month: 'short', day: 'numeric' }));
	}

	$: perDay = Math.round(item.consumptionPerDay * 100) / 100;
</script>

{#if item.consumeIntervalDays !== null}
	<div class="text-xs text-ink-soft space-y-1" data-testid="consumption-details">
		<p>
			Uses <strong class="font-semibold text-ink">{item.decrementPerEvent ?? 1} {item.unit}</strong>
			every {item.consumeIntervalDays} day{item.consumeIntervalDays === 1 ? '' : 's'}
			· {perDay} {item.unit}/day
		</p>
		<p>Started {dateLabel(item.consumeStartedAt)}</p>
		{#if item.nextConsumptionAt}<p>Next automatic use {dateLabel(item.nextConsumptionAt)}</p>{/if}
		<p>Projected runout {dateLabel(item.runoutAt)}</p>
	</div>
{/if}
