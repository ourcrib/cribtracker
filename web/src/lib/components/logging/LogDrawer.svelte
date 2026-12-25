<script lang="ts">
	import { createEventDispatcher } from 'svelte';
	import LogSheet from '$lib/components/LogSheet.svelte';
	import ActivityLogger from './ActivityLogger.svelte';
	import { CATEGORIES } from '$lib/shared';

	export let open = false;
	export let kind: string;
	export let familyId: string | null;
	export let memberId: number | null;
	export let members: { id: number | string; name: string }[] = [];

	const dispatch = createEventDispatcher<{ saved: { message: string }; error: { message: string }; notice: { message: string } }>();

	// The FeedLogger's 4th "Solids" card steers the same drawer to the solids
	// form without a second dialog primitive. A local override keeps the parent's
	// `kind` untouched; it resets only when the parent opens a different kind.
	// Tracking the last *prop* value (not the override) is what lets steerSolids
	// hold: `kind` stays 'feeds' while `activeKind` becomes 'solids', so a naive
	// `if (kind !== activeKind)` would immediately snap it back.
	let activeKind = kind;
	let lastPropKind = kind;
	$: if (kind !== lastPropKind) {
		lastPropKind = kind;
		activeKind = kind;
	}

	$: label = CATEGORIES.find((c) => c.id === activeKind)?.label || 'Activity';

	function steerSolids() {
		activeKind = 'solids';
	}

	function saved(e: CustomEvent<{ message: string }>) {
		open = false;
		dispatch('saved', e.detail);
	}
</script>

<LogSheet bind:open title="Log {label}">
	{#if open}
		{#if memberId !== null}
			<ActivityLogger kind={activeKind} {familyId} {memberId} {members} on:saved={saved} on:error={(e) => dispatch('error', e.detail)} on:notice={(e) => dispatch('notice', e.detail)} on:solids={steerSolids} />
		{:else}
			<p class="text-sm text-ink-soft">Choose a family member first.</p>
		{/if}
	{/if}
</LogSheet>
