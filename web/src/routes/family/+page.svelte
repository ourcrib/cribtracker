<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { browser } from '$app/environment';
	import { tokenExpired } from '$lib/api/client';
	import { authAPI, userAPI, familiesAPI } from '$lib/api/family';
	import { authStore, authActions } from '$lib/stores/authStore';
	import { uiStore, uiActions } from '$lib/stores/uiStore';
	import { notify, fail } from '$lib/stores/feedback';
	import { familyStore, familyActions } from '$lib/stores/family';
	import { trackingListsStore, trackingListsActions } from '$lib/stores/trackingLists';
	import { loadFamilySettings } from '$lib/stores/familySettings';
	import FeedbackToasts from '$lib/components/FeedbackToasts.svelte';
	import EditMemberModal from '$lib/components/EditMemberModal.svelte';
	import { startOutboxSync } from '$lib/logging/outbox';
	import { apiError } from '$lib/logging/recent';
	import { loadReminders, overdueReminders } from '$lib/stores/reminders';
	import { remindersAPI } from '$lib/api/notifications';
	import MemberActivity from '$lib/components/logging/MemberActivity.svelte';
	import MemberSwitcher from '$lib/components/logging/MemberSwitcher.svelte';
	import MemberAttachmentBrowser from '$lib/components/MemberAttachmentBrowser.svelte';
	import Trends from '$lib/components/logging/Trends.svelte';
	import StockGlance from '$lib/components/logging/StockGlance.svelte';
	import GrowthChart from '$lib/components/logging/GrowthChart.svelte';
	import LogDrawer from '$lib/components/logging/LogDrawer.svelte';
	import StockCheckinSheet from '$lib/components/StockCheckinSheet.svelte';
	import StockCheckinBanner from '$lib/components/StockCheckinBanner.svelte';
	import type { CheckinResponse } from '$lib/api/types';
	import { isSnoozed, shouldAutoOpen, snooze } from '$lib/inventory/checkin';
	import { anyRunningTimer, fetchCheckinAfterOutbox } from '$lib/inventory/checkinLifecycle';
	import { reminderNoun, reminderPhrase, CATEGORIES } from '$lib/shared';
	import { Users } from 'lucide-svelte';

	let sheetOpen = false;
	let checkin: CheckinResponse | null = null;
	let checkinOpen = false;
	let checkinAutoOpened = false;
	let checkinSnoozed = false;
	let stockGlanceKey = 0;

	async function loadCheckin(allowAutoOpen = true) {
		const data = await fetchCheckinAfterOutbox();
		applyCheckin(data, allowAutoOpen);
	}

	function applyCheckin(data: CheckinResponse | null, allowAutoOpen = true) {
		checkin = data;
		if (!data || !data.enabled) {
			checkinOpen = false;
			checkinAutoOpened = false;
			checkinSnoozed = false;
			return;
		}
		const familyId = activeFamilyId ?? '';
		const snoozed = familyId ? isSnoozed(sessionStorage, familyId, data.forDate) : false;
		checkinSnoozed = snoozed;
		const memberIds = profiles.map((p) => Number(p.id)).filter((id) => Number.isFinite(id));
		const timerRunning = anyRunningTimer(memberIds, Date.now());
		const auto = allowAutoOpen && shouldAutoOpen({
			enabled: data.enabled,
			due: data.due,
			completedToday: data.completedToday,
			snoozed,
			sheetOpen: sheetOpen || checkinOpen,
			timers: timerRunning ? [{ running: true }] : [],
			hasContent: (data.prompts?.length ?? 0) + (data.standaloneItems?.length ?? 0) > 0,
		});
		if (auto) {
			checkinAutoOpened = true;
			checkinOpen = true;
		} else {
			checkinAutoOpened = false;
			if (data.completedToday || !data.due) checkinOpen = false;
		}
	}

	function onCheckinClosed() {
		if (activeFamilyId && checkin) {
			snooze(sessionStorage, activeFamilyId, checkin.forDate);
			checkinSnoozed = true;
		}
		checkinAutoOpened = false;
	}

	async function onCheckinSubmitted() {
		checkinOpen = false;
		checkinAutoOpened = false;
		if (checkin) checkin = { ...checkin, completedToday: true };
		stockGlanceKey += 1;
		await loadCheckin(false);
	}

	$: if ($uiStore.accountPanelOpen) {
		uiActions.setSection('account');
		uiStore.update((s) => ({ ...s, accountPanelOpen: false }));
	}

	let isAuthenticated = false;

	// The session context — families, the active family, its members, the
	// selection and the summary — lives in $lib/stores/family; the nine
	// tracking lists in $lib/stores/trackingLists.
	$: families = $familyStore.families;
	$: activeFamily = $familyStore.activeFamily;
	$: activeFamilyId = $familyStore.activeFamilyId;
	$: profiles = $familyStore.profiles;
	$: selectedMemberId = $familyStore.selectedMemberId;
	$: defaultProfileId = $familyStore.defaultProfileId;
	$: summary = $familyStore.summary;
	// Tracking categories — a member enables a subset; tabs render from it.
	$: activeCategories = $familyStore.activeCategories;
	$: feedings = $trackingListsStore.feedings;
	$: diapers = $trackingListsStore.diapers;
	$: sleeps = $trackingListsStore.sleeps;
	$: growths = $trackingListsStore.growths;
	$: milestones = $trackingListsStore.milestones;
	$: vaccinations = $trackingListsStore.vaccinations;
	$: moods = $trackingListsStore.moods;
	$: journalEntries = $trackingListsStore.journalEntries;
	$: vitals = $trackingListsStore.vitals;
	$: solidMeals = $trackingListsStore.solidMeals;
	$: listTotals = $trackingListsStore.listTotals;
	$: loadingMore = $trackingListsStore.loadingMore;

	let logKind = 'feeds';

	// The member header's two-way view: Activities (the feed) or Files (the
	// attachment browser). Synced to ?view=files so a refresh or a shared link
	// lands on the same surface; kept in component state (not a store) so
	// switching members stays in Files view (issue #141).
	let memberView: 'activity' | 'files' = 'activity';

	function setMemberView(view: 'activity' | 'files') {
		memberView = view;
		if (browser && window.history?.replaceState) {
			const url = new URL(window.location.href);
			if (view === 'files') url.searchParams.set('view', 'files');
			else url.searchParams.delete('view');
			window.history.replaceState(null, '', url.toString());
		}
	}

	$: selectedMember = profiles.find((b) => Number(b.id) === selectedMemberId) ?? null;

	// The page's refresh entry points, straight from the stores.
	const refreshLists = trackingListsActions.refreshLists;
	const loadMoreLists = trackingListsActions.loadMoreLists;
	const refreshSummary = familyActions.refreshSummary;

	let starredMemberId: number | null = null;

	function starredKey(): string {
		return `cribtracker.starred.${$familyStore.activeFamilyId ?? 'none'}`;
	}

	function loadStarred() {
		try {
			const raw = localStorage.getItem(starredKey());
			starredMemberId = raw ? Number(raw) : null;
		} catch {
			starredMemberId = null;
		}
		if (starredMemberId === null && $familyStore.defaultProfileId !== null) {
			starredMemberId = $familyStore.defaultProfileId;
		}
	}

	function setStarred(memberId: number) {
		starredMemberId = memberId;
		try { localStorage.setItem(starredKey(), String(memberId)); } catch { /* private mode */ }
		familyActions.setDefaultProfile(memberId);
		const member = profiles.find((b) => Number(b.id) === memberId);
		if (member) notify(`${member.name} set as favorite.`);
	}

	// The family/member loading core is familyActions.loadFamilies
	// ($lib/stores/family); this wrapper runs this page's post-load extras.
	async function loadFamilies() {
		const loaded = await familyActions.loadFamilies(() => {
			loadStarred();
			return starredMemberId;
		});
		if (!loaded) return;
		await Promise.all([
			loadFamilySettings({ applyTimezone: true }),
			refreshLists(),
			refreshSummary(),
		]);
		await loadCheckin();
	}

	function setActiveFamily(familyId: string) {
		familyActions.setActiveFamily(familyId);
		loadStarred();
		checkin = null;
		checkinOpen = false;
		checkinAutoOpened = false;
		checkinSnoozed = false;
		loadFamilies();
	}

	function handleLogout() {
		familyActions.handleLogout();
		isAuthenticated = false;
	}

	async function buildFamily(event: SubmitEvent) {
		event.preventDefault();
		fail('');
		if (!familyName.trim()) {
			fail('Give your family a name (e.g. "The Hollybrooks").');
			return;
		}
		creatingBaby = true;
		try {
			const payload: any = { name: familyName.trim() };
			if (newMemberName) {
				payload.member = {
					type: memberType,
					name: newMemberName.trim(),
					birthDate: newBabyBirthDate ? new Date(newBabyBirthDate).toISOString() : undefined,
					gender: newBabyGender,
				};
			}
			const res = await familiesAPI.create(payload);
			const fam = res.data.family;
			notify(`${fam.name} created — your family code is ${fam.familyCode}`);
			familyName = '';
			newMemberName = '';
			newBabyBirthDate = '';
			if (browser) localStorage.setItem('cribtracker.familyId', fam.familyId);
			await loadFamilies();
		} catch (err: any) {
			fail(err.response?.data?.error || 'Failed to create your family.');
			console.error(err);
		} finally {
			creatingBaby = false;
		}
	}

	async function addFamilyMember(event: SubmitEvent) {
		event.preventDefault();
		fail('');
		if (!newMemberName) {
			fail('Member name is required.');
			return;
		}
		if (!activeFamilyId) return;
		creatingBaby = true;
		try {
			const res = await familiesAPI.addMember(activeFamilyId, {
				type: memberType,
				name: newMemberName.trim(),
				birthDate: newBabyBirthDate ? new Date(newBabyBirthDate).toISOString() : undefined,
				gender: newBabyGender,
			});
			notify(`${res.data.member.name} added to the family.`);
			newMemberName = '';
			newBabyBirthDate = '';
			await loadFamilies();
		} catch (err: any) {
			fail(err.response?.data?.error || 'Failed to add family member.');
			console.error(err);
		} finally {
			creatingBaby = false;
		}
	}

	async function refreshUserProfile() {
		try {
			const res = await userAPI.getMe();
			const u = res.data.user;
			if (u) {
				authActions.setUser({
					id: Number(u.id),
					email: u.email,
					firstName: u.first_name ?? u.firstName ?? '',
					lastName: u.last_name ?? u.lastName ?? '',
					createdAt: u.created_at ?? u.createdAt ?? '',
				});
			}
			loadReminders();
		} catch {
			// getMe failing is not worth a toast
		}
	}

	async function selectMember(memberId: number) {
		familyActions.selectMember(memberId);
		await refreshLists();
		await refreshSummary();
	}

	async function setQuickLink(kind: string, pin: boolean) {
		if (!activeFamilyId || !selectedMember) return;
		const current: string[] = selectedMember.quickLinks?.length ? selectedMember.quickLinks : activeCategories.slice(0, 4);
		const next = pin
			? current.includes(kind) ? current : [...current, kind]
			: current.filter((k) => k !== kind);
		try {
			await familiesAPI.updateMember(activeFamilyId, Number(selectedMember.id), { quickLinks: next });
			familyActions.patchProfile(Number(selectedMember.id), { quickLinks: next });
		} catch (err: any) {
			console.error('Failed to update quick links', err);
		}
	}

	async function saveDashboardTiles(tiles: string[] | null) {
		if (!activeFamilyId || !selectedMember) return;
		try {
			await familiesAPI.updateMember(activeFamilyId, Number(selectedMember.id), { dashboardTiles: tiles });
			familyActions.patchProfile(Number(selectedMember.id), { dashboardTiles: tiles });
			notify('Dashboard panel saved.');
		} catch (err: any) {
			fail(err.response?.data?.error || 'Failed to update dashboard tiles');
		}
	}

	let editingMember: any = null;

	let familyName = '';
	let memberType = 'child';
	let newMemberName = '';
	let newBabyBirthDate = '';
	let newBabyGender = 'female';
	let creatingBaby = false;

	function openEditMember(baby: any) {
		editingMember = baby;
		fail('');
	}

	function closeEditMember() {
		editingMember = null;
	}

	async function deleteEditMember(e: CustomEvent<{ name: string }>) {
		if (!editingMember || !activeFamilyId) return;
		if (!confirm(`Delete "${e.detail.name}" and ALL of their records? This cannot be undone.`)) return;
		try {
			await familiesAPI.removeMember(activeFamilyId, Number(editingMember.id));
			notify('Member deleted.');
			editingMember = null;
			await loadFamilies();
		} catch (err: any) {
			fail(err.response?.data?.error || 'Failed to delete member.');
		}
	}

	async function saveEditMember(e: CustomEvent<Record<string, any>>) {
		if (!editingMember || !activeFamilyId) return;
		try {
			await familiesAPI.updateMember(activeFamilyId, Number(editingMember.id), e.detail);
			notify('Member updated.');
			editingMember = null;
			await loadFamilies();
		} catch (err: any) {
			fail(err.response?.data?.error || 'Failed to update member.');
		}
	}

	async function inviteMemberEmail(email: string) {
		if (!email || !activeFamilyId) return;
		try {
			await familiesAPI.invite(activeFamilyId, email);
			notify(`Invite sent to ${email}.`);
		} catch (err: any) {
			fail(err.response?.data?.error || 'Failed to send invite.');
		}
	}

	async function onMemberAvatarSelected(e: CustomEvent<{ file: File }>) {
		const file = e.detail.file;
		if (!file || !editingMember || !activeFamilyId) return;
		try {
			await familiesAPI.uploadAvatar(activeFamilyId, Number(editingMember.id), file);
			notify('Profile photo updated.');
			await loadFamilies();
		} catch (err: any) {
			fail(err.response?.data?.error || 'Failed to upload photo.');
		}
	}

	let stopOutboxSync: (() => void) | undefined;

	function openLog(kind: string) {
		logKind = kind;
		sheetOpen = true;
	}

	async function onLogged(e: CustomEvent<{ message: string }>) {
		notify(e.detail.message);
		await refreshLists();
		await refreshSummary();
	}

	/**
	 * A parked feed timer was stopped and logged by the "In progress" strip
	 * (issue #101), without the log sheet ever opening. Same handling as a
	 * logged record: say so, and pull the lists and summary so the record shows.
	 */
	async function onAutoStopped(e: CustomEvent<{ message: string }>) {
		notify(e.detail.message);
		await refreshLists();
		await refreshSummary();
	}

	// ── Compact reminders strip (issue #145) ─────────────────────────────────
	let remindersExpanded = false;
	let completingReminderId: number | null = null;
	let remindersLogOpen = false;
	let remindersLogKind = 'routines';
	let remindersLogMemberId: number | null = null;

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

	function categoryLabel(id: string | null | undefined): string {
		return reminderNoun(id ?? null);
	}

	function reminderTitle(o: any): string {
		if (o.kind === 'inactivity' || (o.conditions && o.conditions.length)) {
			const what = o.conditions?.length ? reminderPhrase(o.conditions, o.match) : reminderNoun(o.category);
			return `No ${what} in ${o.kind === 'inactivity' ? o.hours : o.intervalDays}${o.kind === 'inactivity' ? 'h' : 'd'}`;
		}
		return `${o.label || o.category} · every ${o.intervalDays}d`;
	}

	async function remindDone(o: any) {
		completingReminderId = o.id;
		try {
			await remindersAPI.done(o.id);
			notify(`${o.label || o.category} marked done`);
			await loadReminders();
			await refreshLists();
			await refreshSummary();
		} catch (e: any) {
			fail(apiError(e, 'Could not mark that done.'));
		} finally {
			completingReminderId = null;
		}
	}

	function remindLog(o: any) {
		remindersLogKind = logCategoryFor(o.conditions?.[0]?.category);
		remindersLogMemberId = o.targetId ?? selectedMemberId;
		remindersLogOpen = true;
	}

	function onRemindersLogged(e: CustomEvent<{ message: string }>) {
		notify(e.detail.message);
		void refreshLists();
		void refreshSummary();
	}

	onMount(async () => {
		if (browser) {
			loadStarred();
			const params = new URLSearchParams(window.location.search);
			const verifyParam = params.get('verify');
			const resetParam = params.get('reset');
			if (params.get('view') === 'files') memberView = 'files';
			if (verifyParam) {
				try {
					const res = await authAPI.verifyEmail(verifyParam);
					notify(res.data.message || 'Email verified.');
				} catch (err: any) {
					fail(err.response?.data?.error || 'Verification failed.');
				}
				if (window.history.replaceState) window.history.replaceState(null, '', window.location.pathname);
			}
			if (resetParam) {
				notify('Enter a new password to complete your password reset.');
				if (window.history.replaceState) window.history.replaceState(null, '', window.location.pathname);
			}
			const token = localStorage.getItem('token');
			isAuthenticated = !!token && !tokenExpired();
			if (!isAuthenticated) familyActions.reset();
			if (isAuthenticated) {
				await Promise.all([loadFamilies(), refreshUserProfile()]);
				stopOutboxSync = startOutboxSync(async () => {
					await refreshLists();
					await refreshSummary();
				});
			}
			for (let i = localStorage.length - 1; i >= 0; i--) {
				const k = localStorage.key(i);
				if (k && /^(?:cribtracker|nido)\.timer\.\d+$/.test(k)) localStorage.removeItem(k);
			}
		}
	});

	onDestroy(() => {
		if (stopOutboxSync) stopOutboxSync();
	});
</script>

<svelte:head><title>Family · CribTracker</title></svelte:head>

<FeedbackToasts />

<div class="max-w-4xl mx-auto px-4 py-4 md:py-6">
	{#if families.length === 0}
		<!-- FAMILY ONBOARDING: build your family first -->
		<div class="flex justify-end mb-4">
			<button type="button" class="px-3 py-1 text-sm bg-surface2 text-ink-soft rounded-md hover:bg-line-soft" on:click={handleLogout}>Sign Out</button>
		</div>
		<div class="max-w-2xl mx-auto bg-surface rounded-lg shadow-card p-4 md:p-6">
			<h2 class="text-2xl font-display font-semibold mb-2">Build your family</h2>
			<p class="text-ink-soft mb-4">CribTracker is family-first. Start by naming your family — anyone you invite joins it.</p>
			<form on:submit={buildFamily}>
				<div class="mb-4">
					<label for="family-name" class="block text-sm font-medium text-ink-soft mb-1">Family Name</label>
					<input id="family-name" bind:value={familyName} required class="w-full px-3 py-2 border border-line rounded-md" placeholder="The Hollybrooks" />
				</div>

				<fieldset class="border border-line-soft rounded-lg p-4 mb-4">
					<legend class="text-sm text-ink-soft px-2">Add your first family member (optional)</legend>
					<div class="mb-3">
						<label for="member-type" class="block text-sm font-medium text-ink-soft mb-1">Member Type</label>
						<select id="member-type" bind:value={memberType} class="w-full px-3 py-2 border border-line rounded-md">
							<option value="child" selected>Child</option>
							<option value="adult">Adult</option>
						</select>
					</div>
					<div class="mb-3">
						<label for="member-name" class="block text-sm font-medium text-ink-soft mb-1">Name</label>
						<input id="member-name" bind:value={newMemberName} class="w-full px-3 py-2 border border-line rounded-md" placeholder="Aiden" />
					</div>
					<div class="grid grid-cols-2 gap-3">
						<div>
							<label for="member-dob" class="block text-sm font-medium text-ink-soft mb-1">Birth Date</label>
							<input id="member-dob" type="date" bind:value={newBabyBirthDate} class="w-full px-3 py-2 border border-line rounded-md" />
						</div>
						<div>
							<label for="member-gender" class="block text-sm font-medium text-ink-soft mb-1">Sex</label>
							<select id="member-gender" bind:value={newBabyGender} class="w-full px-3 py-2 border border-line rounded-md">
								<option value="female" selected>Female</option>
								<option value="male">Male</option>
								<option value="other">Other</option>
							</select>
						</div>
					</div>
				</fieldset>

				<button type="submit" disabled={creatingBaby} class="w-full bg-primary text-on-primary py-2 px-4 rounded-md hover:bg-primary disabled:opacity-50">
					{creatingBaby ? 'Creating...' : 'Build Family'}
				</button>
			</form>
		</div>
	{:else if profiles.length === 0}
		<!-- Family exists, no members yet -->
		<div class="flex items-center justify-between mb-6">
			<div>
				<h2 class="text-2xl font-display font-semibold">{activeFamily?.name}
					<span class="text-accent font-mono text-sm">({activeFamily?.familyCode})</span>
				</h2>
			</div>
			<button type="button" class="px-4 py-2 bg-primary text-on-primary rounded-md hover:bg-primary" on:click={handleLogout}>Sign Out</button>
		</div>

		<div class="max-w-2xl mx-auto bg-surface rounded-lg shadow-card p-4 md:p-6">
			<h3 class="text-xl font-display font-semibold mb-2">Add your first family member</h3>
			<p class="text-ink-soft mb-4">Adding a Baby is the first supported member type.</p>
			<form on:submit={addFamilyMember}>
				<div class="mb-3">
					<label for="member-type-2" class="block text-sm font-medium text-ink-soft mb-1">Member Type</label>
					<select id="member-type-2" bind:value={memberType} class="w-full px-3 py-2 border border-line rounded-md">
						<option value="child" selected>Child</option>
						<option value="adult">Adult</option>
					</select>
				</div>
				<div class="mb-3">
					<label for="member-name-2" class="block text-sm font-medium text-ink-soft mb-1">Name</label>
					<input id="member-name-2" bind:value={newMemberName} required class="w-full px-3 py-2 border border-line rounded-md" placeholder="Aiden" />
				</div>
				<div class="grid grid-cols-2 gap-3 mb-3">
					<div>
						<label for="member-dob-2" class="block text-sm font-medium text-ink-soft mb-1">Birth Date</label>
						<input id="member-dob-2" type="date" bind:value={newBabyBirthDate} class="w-full px-3 py-2 border border-line rounded-md" />
					</div>
					<div>
						<label for="member-gender-2" class="block text-sm font-medium text-ink-soft mb-1">Sex</label>
						<select id="member-gender-2" bind:value={newBabyGender} class="w-full px-3 py-2 border border-line rounded-md">
							<option value="female" selected>Female</option>
							<option value="male">Male</option>
							<option value="other">Other</option>
						</select>
					</div>
				</div>
				<button type="submit" disabled={creatingBaby} class="w-full bg-primary text-on-primary py-2 px-4 rounded-md hover:bg-primary disabled:opacity-50">
					{creatingBaby ? 'Adding...' : 'Add Family Member'}
				</button>
			</form>
		</div>
	{:else}
		<!-- Pure, fast 2-click care & logging interface -->
		<div class="flex flex-wrap items-center justify-between gap-3 mb-6">
			<div class="flex items-center gap-3">
				{#if families.length > 1}
					<div class="flex overflow-x-auto no-scrollbar">
						<div class="flex gap-2">
							{#each families as fam}
								<button type="button" on:click={() => setActiveFamily(fam.familyId)} class="{activeFamilyId === fam.familyId ? 'bg-surface2 text-ink border-line' : 'bg-surface text-ink-soft border-line-soft'} h-9 px-3 rounded-full text-xs border flex items-center gap-2 whitespace-nowrap font-semibold transition-colors">
									<Users class="w-3 h-3" />
									{fam.name}
								</button>
							{/each}
						</div>
					</div>
				{/if}

				<MemberSwitcher
					members={profiles.map((b) => ({ id: Number(b.id), name: b.name, avatar: b.avatar, stage: b.stage }))}
					selectedId={selectedMemberId}
					starredId={starredMemberId}
					familyId={activeFamilyId}
					on:select={(e) => selectMember(e.detail.memberId)}
					on:star={(e) => { setStarred(e.detail.memberId); selectMember(e.detail.memberId); }}
				/>

				<div class="flex bg-surface2 rounded-md p-1 shrink-0" role="group" aria-label="Member view">
					<button type="button" on:click={() => setMemberView('activity')} data-testid="member-view-activity" class="{memberView === 'activity' ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft hover:text-ink'} h-9 px-3 rounded-md text-sm font-semibold transition-colors">Activity</button>
					<button type="button" on:click={() => setMemberView('files')} data-testid="member-view-files" class="{memberView === 'files' ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft hover:text-ink'} h-9 px-3 rounded-md text-sm font-semibold transition-colors">Files</button>
				</div>
			</div>

			<div class="flex items-center gap-2">
				{#if selectedMember?.email}
					<button type="button" on:click={() => inviteMemberEmail(selectedMember.email)} class="h-9 px-3 rounded-md bg-surface border border-line-soft text-xs font-semibold text-accent hover:bg-surface2">
						Invite
					</button>
				{/if}
				{#if selectedMember}
					<button type="button" data-testid="edit-selected-member" on:click={() => openEditMember(selectedMember)} class="h-9 px-3 rounded-md bg-surface border border-line-soft text-xs font-semibold text-ink-soft hover:text-ink">
						Edit {selectedMember.name}
					</button>
				{/if}
				<a href="/settings" class="h-9 px-3 rounded-md bg-surface border border-line-soft text-xs font-semibold text-ink-soft hover:text-ink inline-flex items-center">
					Members &rarr;
				</a>
			</div>
		</div>

		{#if checkin && checkin.enabled && checkin.due && !checkin.completedToday && (checkinSnoozed || !checkinAutoOpened)}
			<StockCheckinBanner
				window={checkin.window}
				forDate={checkin.forDate}
				on:open={() => (checkinOpen = true)}
			/>
		{/if}

		{#if $overdueReminders.length > 0}
			{@const first = $overdueReminders[0]}
			{@const rest = $overdueReminders.slice(1)}
			<div class="bg-danger border border-danger-line text-danger-text rounded-lg px-3 py-1.5 mb-3" data-testid="reminders-banner">
				<div class="flex items-center justify-between gap-2.5">
					<p class="min-w-0 text-xs sm:text-sm font-semibold text-danger-text truncate">
						{reminderTitle(first)}
					</p>
					<div class="flex items-center gap-1.5 shrink-0">
						{#if first.conditions && first.conditions.length > 0}
							<button type="button" on:click={() => remindLog(first)} class="h-9 px-2.5 rounded-md bg-surface text-ink border border-danger-line/40 text-xs font-semibold hover:bg-surface2">Log {categoryLabel(first.conditions[0]?.category)}</button>
						{:else}
							<button type="button" on:click={() => remindDone(first)} disabled={completingReminderId === first.id} class="h-9 px-2.5 rounded-md bg-surface text-ink border border-danger-line/40 text-xs font-semibold hover:bg-surface2 disabled:opacity-50">Done</button>
						{/if}
						{#if rest.length > 0}
							<button type="button" on:click={() => (remindersExpanded = !remindersExpanded)} class="h-9 px-2 rounded-md text-xs font-semibold text-danger-text underline underline-offset-2">{remindersExpanded ? 'Hide' : `+${rest.length}`}</button>
						{/if}
					</div>
				</div>
				{#if remindersExpanded && rest.length > 0}
					<ul class="mt-1.5 pt-1.5 border-t border-danger-line/30 space-y-1.5">
						{#each rest as o (o.id)}
							<li class="flex items-center justify-between gap-2.5">
								<p class="min-w-0 text-xs sm:text-sm font-medium text-danger-text truncate">{reminderTitle(o)}</p>
								<div class="shrink-0">
									{#if o.conditions && o.conditions.length > 0}
										<button type="button" on:click={() => remindLog(o)} class="h-9 px-2.5 rounded-md bg-surface text-ink border border-danger-line/40 text-xs font-semibold hover:bg-surface2">Log {categoryLabel(o.conditions[0]?.category)}</button>
									{:else}
										<button type="button" on:click={() => remindDone(o)} disabled={completingReminderId === o.id} class="h-9 px-2.5 rounded-md bg-surface text-ink border border-danger-line/40 text-xs font-semibold hover:bg-surface2 disabled:opacity-50">Done</button>
									{/if}
								</div>
							</li>
						{/each}
					</ul>
				{/if}
			</div>
		{/if}

{#if memberView === 'activity'}
			<MemberActivity
				memberName={selectedMember?.name || 'Selected'}
				memberId={selectedMemberId}
				{summary}
				{activeCategories}
				quickLinks={selectedMember?.quickLinks ?? null}
				dashboardTiles={selectedMember?.dashboardTiles ?? null}
				stage={selectedMember?.stage ?? null}
				{feedings} {diapers} {sleeps} {growths}
				{milestones} {vaccinations} {moods} {journalEntries} {vitals} {solidMeals}
				totals={listTotals}
				{loadingMore}
				on:log={(e) => openLog(e.detail.kind)}
				on:autostopped={onAutoStopped}
				on:loadmore={loadMoreLists}
				on:refresh={async () => { await refreshLists(); await refreshSummary(); }}
				on:pin={(e) => setQuickLink(e.detail.kind, true)}
				on:unpin={(e) => setQuickLink(e.detail.kind, false)}
				on:saveTiles={(e) => saveDashboardTiles(e.detail.tiles)}
				on:files={() => setMemberView('files')}
			>
				<!-- Rates over the last week, next to the last-seen tiles: the
				     tiles say "how long ago", this says "how often". -->
				{#if selectedMember}
					<div class="mt-6">
						<Trends memberId={Number(selectedMember.id)} memberName={selectedMember.name} categories={activeCategories} />
					</div>
				{/if}

				<div class="mt-6">
					{#key stockGlanceKey}
						<StockGlance />
					{/key}
				</div>
			</MemberActivity>

			{#if selectedMember && selectedMember.type === 'child' && activeCategories.includes('growth')}
				<div class="mt-6">
					<GrowthChart memberId={Number(selectedMember.id)} memberName={selectedMember.name} />
				</div>
			{/if}
		{:else}
			<MemberAttachmentBrowser
				memberId={selectedMemberId}
				memberName={selectedMember?.name || 'Selected'}
				on:changed={async () => { await refreshLists(); await refreshSummary(); }}
			/>
		{/if}
	{/if}

	{#if editingMember}
		<EditMemberModal
			member={editingMember}
			mode="stage"
			familyId={activeFamilyId}
			on:save={saveEditMember}
			on:delete={deleteEditMember}
			on:invite={(e) => inviteMemberEmail(e.detail.email)}
			on:avatar={onMemberAvatarSelected}
			on:close={closeEditMember}
		/>
	{/if}
</div>

<LogDrawer
	bind:open={sheetOpen}
	kind={logKind}
	familyId={activeFamilyId}
	memberId={selectedMemberId}
	members={profiles}
	on:saved={onLogged}
	on:error={(e) => fail(e.detail.message)}
	on:notice={(e) => notify(e.detail.message)}
/>

<LogDrawer
	bind:open={remindersLogOpen}
	kind={remindersLogKind}
	familyId={activeFamilyId}
	memberId={remindersLogMemberId}
	members={profiles}
	on:saved={onRemindersLogged}
	on:error={(e) => fail(e.detail.message)}
	on:notice={(e) => notify(e.detail.message)}
/>

<StockCheckinSheet
	{checkin}
	bind:open={checkinOpen}
	on:close={onCheckinClosed}
	on:submitted={onCheckinSubmitted}
/>
