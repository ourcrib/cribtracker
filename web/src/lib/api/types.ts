// src/lib/api/types.ts — every interface and type the API modules and their
// importers share. Shapes mirror the API's JSON responses; keep them here
// uniformly rather than beside each domain module.

export interface FamilyAccount {
	id: string;
	name: string;
	email: string;
	emailVerified: boolean;
}

export interface PageOptions {
  limit?: number;
  offset?: number;
}

/** The outcome of reading text off a stored file, for search (HOME #69). */
export type OcrStatus = 'done' | 'empty' | 'unavailable' | 'failed';

/** The metadata for one stored file, as every attachment endpoint returns it. */
export type AttachmentMeta = {
  id: number;
  refType: string;
  refId: number;
  filename: string | null;
  contentType: string;
  size: number;
  url: string;
  /** Whether the file's text was extracted for search; absent when never tried. */
  ocrStatus?: OcrStatus | null;
  /** The extracted text, when the file was read; null when there is none. */
  ocrText?: string | null;
  /** The OCR language the text was read in (HOME #99); null = unknown/never read. */
  ocrLanguage?: string | null;
  createdAt?: string;
  createdBy?: string | null;
  /**
   * The parent record the file hangs off, enriched on GET /attachments?memberId
   * (issue #141); null for a subject/profile file or one whose record is gone.
   * Carries enough to render a readable name and jump straight into editing.
   */
  record?: AttachmentRecordSummary | null;
};

/** A lean summary of the record an attachment belongs to (issue #141). */
export type AttachmentRecordSummary = {
  kind: string;
  category: string;
  label: string | null;
  summary: string | null;
  occurredAt: string | null;
};

/** A vital sign reading — blood pressure carries two numbers, the rest one. */
export interface Vital {
  id: number;
  memberId: number;
  kind: string;
  systolic: number | null;
  diastolic: number | null;
  value: number | null;
  unit: string | null;
  recordedAt: string;
  notes: string | null;
  createdAt: string;
  createdBy: string | null;
  createdByName: string | null;
}

/** A food offered in a solid meal (issue #139). */
export interface SolidMealItem {
  id: number;
  foodCode: string | null;
  customFoodId: number | null;
  name: string;
  foodGroup: string;
  allergens: string[];
  ironRich: boolean;
  response: 'liked' | 'neutral' | 'refused';
  suspectAllergen: boolean;
}

/** A solid meal / tasting record — one plate of foods, with optional reaction. */
export interface SolidMeal {
  id: number;
  memberId: number;
  eatenAt: string;
  mealType: string;
  preparation: string | null;
  items: SolidMealItem[];
  hasReaction: boolean;
  reactionSeverity: string | null;
  reactionSymptoms: string[];
  reactionOnset: string | null;
  notes: string | null;
  createdAt: string;
  createdBy: string | null;
  createdByName: string | null;
}

/** A standing medication with its schedule state. */
export interface Medication {
  id: number;
  subjectId: number;
  memberName: string;
  name: string;
  dose: string | null;
  frequency: string;
  frequencyLabel: string;
  startDate: string;
  endDate: string | null;
  notes: string | null;
  active: boolean;
  lastDoseAt: string | null;
  nextDueAt: string | null;
  due: boolean;
}

export interface MedicationFrequency {
  id: string;
  label: string;
  hours: number | null;
}

export type ComponentStatus = 'ok' | 'warn' | 'down';

export interface OverviewMetric {
  label: string;
  value: string;
}

export interface OverviewComponent {
  key: string;
  name: string;
  status: ComponentStatus;
  summary: string;
  /** Capacity used, 0–100, for components with a volume; else null. */
  usagePct: number | null;
  metrics: OverviewMetric[];
}

export interface SystemOverview {
  generatedAt: string;
  instance: {
    node: string;
    platform: string;
    pid: number;
    uptimeSeconds: number;
    hostname: string;
    dataDir: string;
    blobDir: string;
    memoryRssBytes: number;
    memoryHeapUsedBytes: number;
    loadAverage: number | null;
  };
  rollup: {
    families: number;
    activeFamilies: number;
    orphanedFamilies: number;
    accounts: number;
    platformAdmins: number;
    familyDbFiles: number;
    familyDbBytes: number;
    familyDbWalBytes: number;
    registryBytes: number;
    attachmentFiles: number;
    attachmentBytes: number;
    diskFreeBytes: number | null;
    diskTotalBytes: number | null;
  };
  components: OverviewComponent[];
}

export interface RegistryFamilyRow {
  familyId: string;
  name: string;
  familyCode: string | null;
  status: string;
  /** Accounts whose routing points here; 0 means the family is retained but unreachable. */
  accountCount: number;
  /** When the family last recorded anything; null when it never has. */
  lastRecordAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RegistryUserRow {
  email: string;
  familyId: string;
  userId: string;
  role: string;
  isPlatformAdmin: boolean;
  /** When the account last signed in; null when it never has. */
  lastLoginAt: string | null;
  /** When the account last recorded anything; null when it never has. */
  lastRecordAt: string | null;
  /** When the 14-day inactivity warning was emailed; null when not sent. */
  inactivityWarn14dSentAt: string | null;
  /** When the 7-day inactivity warning was emailed; null when not sent. */
  inactivityWarn7dSentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RegistryLeaseRow {
  name: string;
  holder: string;
  acquiredAt: string;
  expiresAt: string;
}

export interface RegistrySettingsView {
  signupEnabled: boolean;
  signupEnvLocked: boolean;
  emailVerification: boolean;
  /** Whether inactive accounts are retired automatically. */
  inactivityRetirementEnabled: boolean;
  /** Whether INACTIVITY_RETIREMENT_ENABLED pins the setting, locking the toggle. */
  inactivityRetirementEnvLocked: boolean;
  /** Days of inactivity before an account is retired. */
  inactivityRetirementDays: number;
  smtpHost: string | null;
  smtpPort: number | null;
  smtpFrom: string | null;
  smtpUserSet: boolean;
  smtpPassSet: boolean;
  smtpConfigured: boolean;
  updatedAt: string;
}

export interface RegistryView {
  families: RegistryFamilyRow[];
  users: RegistryUserRow[];
  leases: RegistryLeaseRow[];
  settings: RegistrySettingsView;
}

/** The controlled vocabulary of home asset categories (API is the source of truth). */
export type AssetCategoryId = 'vehicle' | 'appliance' | 'hvac' | 'structure' | 'outdoor' | 'other';

/** A durable thing the family owns that needs care. Not inventory stock. */
export interface Asset {
	id: number;
	name: string;
	category: AssetCategoryId;
	/** The residence this asset lives at (a homes row), or null = family-wide. */
	homeId: number | null;
	/** The identity quartet: keys manuals and the "add a car" populate moment. */
	identity: {
		manufacturer: string | null;
		model: string | null;
		modelYear: number | null;
		serial: string | null;
	};
	acquiredAt: string | null;
	/** Cents. Kept integer so a cost rollup never invents precision. */
	purchasePrice: number | null;
	/** A manufacturer/parts manual link (PRD §7.4), alongside any manual files. */
	manualUrl: string | null;
	notes: string | null;
	/** Attachment id of the asset's photo, or null. */
	picture: number | null;
	archivedAt: string | null;
	createdAt: string | null;
	updatedAt: string | null;
}

export interface InventoryItem {
	id: number;
	memberId: number | null;
	name: string;
	category: string;
	variant: string | null;
	quantity: number;
	unit: string;
	packSize: number | null;
	leadDays: number | null;
	/**
	 * The rule's activity, mirrored from consumptionRule for older readers.
	 * Null when the item is not consumed by logged events.
	 */
	eventCategory: string | null;
	/** The single option the rule narrowed to, when one attribute is filtered to one value. */
	eventOption: string | null;
	/** Units of the activity that make one whole use (N in "1 per N"). */
	unitsPerDecrement: number | null;
	/** Progress toward the next whole use, accrued between logs. */
	consumeCarry: number;
	decrementPerEvent: number | null;
	/** The real rule — activity, conditions, ratio — or null when unlinked. */
	consumptionRule: ConsumptionRule | null;
	active: boolean;
	notes: string | null;
	consumptionPerDay: number;
	daysOfCover: number | null;
	runoutAt: string | null;
	lowConfidence: boolean;
	/** True when a rule is firing for this item right now. */
	alerting: boolean;
	/** What the adjustment ledger says the count should be, or null with no history. */
	ledgerQuantity: number | null;
	/** ledgerQuantity minus quantity; non-zero means the two disagree. */
	drift: number | null;
	/** Days between automatic uses, for things consumed by the calendar. */
	consumeIntervalDays: number | null;
	consumeStartedAt: string | null;
	/** Optional expiry date; drives the days_to_expiry signal. */
	expiresAt: string | null;
	/** Whole days until expiry, or null when unset or already past. */
	daysToExpiry: number | null;
	/** When the next automatic use falls due, once catch-up is settled. */
	nextConsumptionAt: string | null;
}

export interface InventoryAlert {
	ruleId: number;
	itemId: number;
	itemName: string;
	signal: string;
	signalLabel: string;
	comparator: 'lt' | 'lte' | 'gt' | 'gte';
	threshold: number;
	value: number;
	unit: string;
	/** False once the family has already been told about this crossing. */
	notified: boolean;
	message: string;
}

export interface Audience {
	kind: 'family' | 'users';
	ids: string[];
}

export interface InventoryRule {
	id: number;
	itemId: number | null;
	category: string | null;
	signal: string;
	comparator: 'lt' | 'lte' | 'gt' | 'gte';
	threshold: number;
	repeatDays: number | null;
	enabled: boolean;
	createdBy: string | null;
	createdByName: string | null;
	audienceKind: 'family' | 'users';
	audienceIds: string[];
}

export interface ReminderCondition {
	category: string;
	values?: string[];
}

/** One dimension of an activity a rule can filter on (a feed's type, a milestone's kind). */
export interface ActivityAttribute {
	/** What the condition names, e.g. 'type' or 'kind'. */
	key: string;
	/** The column the route stores it in; where emitActivity reads the event's value. */
	column: string;
	kind: 'enum' | 'number' | 'text';
	/** Known values for enum attributes, the registry's vocabulary merged with the family's own. */
	values: string[];
}

/** A logged category an inventory item can be consumed by (GET /inventory/activities). */
export interface ConsumableActivity {
	/** The category — what a rule's sourceCategory stores ('vitamins', 'feeds'). */
	id: string;
	/** The table the category's records land in ('events', 'feedings'). */
	table: string;
	label: string;
	/** Dimensions a rule may narrow to; empty for a category with no options (growth, journal). */
	attributes: ActivityAttribute[];
}

/** One requirement an event's attributes must meet: its 'type' among these values. */
export interface ConsumptionCondition {
	attr: string;
	values: string[];
}

/** The rule stored beside an item: subtract X for every N units of logged category Y. */
export interface ConsumptionRule {
	sourceCategory: string;
	/** 'all' conditions must hold; 'any' at least one. Empty conditions match every event. */
	match: 'all' | 'any';
	conditions: ConsumptionCondition[];
	/** Units of the activity that make one whole use (N in "X per N"). */
	unitsPerUse: number;
	/** How many items one whole use subtracts (X in "X per N"). */
	amountPerUse: number;
	/**
	 * When set, the bill is the event's own number for this attribute
	 * (a feed's 'amountOz') instead of the whole-use ratio — a formula can
	 * loses exactly the ounces each bottle held.
	 */
	amountAttr: string | null;
	/** Accrued progress toward the next whole use. */
	consumeCarry: number;
}

export interface ReminderCatalogCategory {
	id: string;
	label: string;
	options: string[];
}

export type ReminderMatch = 'any' | 'all';

export interface Reminder {
	id: number;
	kind: 'inactivity' | 'interval';
	category: string | null;
	conditions: ReminderCondition[];
	match: ReminderMatch;
	targetType: 'member' | 'home';
	targetId: number | null;
	label: string | null;
	hours: number | null;
	intervalDays: number | null;
	lastAt: string | null;
	enabled: boolean;
	overdue: boolean;
	since: string | null;
	createdBy: string | null;
	createdByName: string | null;
	/** Who last completed this rule, from the completion ledger. */
	lastCompletedByName: string | null;
}

/** One manual reminder completion (the ledger behind "mark done", issue #145). */
export interface ReminderCompletion {
	id: number;
	reminderId: number | null;
	targetType: 'member' | 'home' | null;
	targetId: number | null;
	label: string;
	completedAt: string;
	notes: string | null;
	eventId: number | null;
	completedBy: string | null;
	completedByName: string | null;
	memberName: string | null;
}

/** A unified completion-history item: a reminder completion or a medication dose. */
export interface CompletionItem {
	kind: 'reminder' | 'medication';
	id: number;
	label: string;
	dose?: string | null;
	completedAt: string;
	notes: string | null;
	completedBy: string | null;
	completedByName: string | null;
	memberName: string | null;
	reminderId?: number | null;
	medicationId?: number | null;
	eventId?: number | null;
}

export interface DiaperBand {
	size: string;
	/** Weight at which the child moves into this size. */
	weightBandMinKg: number | null;
	/** Weight at which they grow out of it. Null when the size is open-ended. */
	weightBandMaxKg: number | null;
}

export interface NotifySchedule {
	enabled: boolean;
	running: boolean;
	intervalMinutes: number;
}

export interface NotifySummary {
	total: number;
	activity: number;
	inventory: number;
	/** Doses due by their schedule, counted family-wide. */
	medications?: number;
}

export interface Plan {
	id: number;
	subject_id: number;
	category: string;
	scheduled_at: string;
	title: string | null;
	notes: string | null;
	data: Record<string, unknown>;
	status: 'planned' | 'fulfilled' | 'missed' | 'cancelled';
	fulfilled_by: number | null;
	overdue: boolean;
	created_at: string;
}

// ---------------------------------------------------------------------------
// HOME care loop — meters (#66), schedules (#67), maintenance (#68)
// ---------------------------------------------------------------------------

export type MeterKind = 'distance' | 'time' | 'count';

export interface MeterReading {
	id: number;
	value: number;
	recordedAt: string;
	source: string;
	maintenanceEntryId: number | null;
}

export interface MeterEstimate {
	/** The value today: the last confirmed reading, or the interpolation. */
	value: number;
	estimated: boolean;
	asOf: string;
	ratePerDay: number;
}

export interface Meter {
	id: number;
	assetId: number | null;
	homeId: number | null;
	kind: MeterKind;
	unit: string;
	label: string | null;
	/** Newest first. */
	readings: MeterReading[];
	lastReading: MeterReading | null;
	estimate: MeterEstimate | null;
	createdAt: string | null;
	updatedAt: string | null;
}

export type IntervalUnit = 'days' | 'months';

export type ScheduleCondition =
	| { kind: 'interval'; every: number; unit: IntervalUnit }
	| { kind: 'meter'; meterId: number; every: number }
	| { kind: 'seasonal'; start: string; end: string };

export type ConditionState = 'ok' | 'due' | 'overdue';

export interface ConditionStatus {
	kind: ScheduleCondition['kind'];
	label: string;
	state: ConditionState;
	dueAt: string | null;
	remaining: number | null;
	remainingUnit: 'days' | string;
	detail: string;
}

export interface SeasonalStatus {
	window: { start: string; end: string };
	state: 'upcoming' | 'open' | 'closed';
	satisfied: boolean;
	skipped: boolean;
	entryAt: string | null;
	skipReason: string | null;
	remainingDays: number;
}

export interface ScheduleStatus {
	state: ConditionState;
	dueAt: string | null;
	remainingDays: number | null;
	conditions: ConditionStatus[];
	season: SeasonalStatus | null;
}

export interface Schedule {
	id: number;
	assetId: number | null;
	homeId: number | null;
	task: string;
	conditions: ScheduleCondition[];
	match: 'any' | 'all';
	leadDays: number;
	archivedAt: string | null;
	createdAt: string | null;
	status: ScheduleStatus;
}

export interface ConsumedItem {
	itemId: number;
	quantity: number;
	name?: string;
	unit?: string;
}

export interface MaintenanceEntry {
	id: number;
	assetId: number | null;
	homeId: number | null;
	scheduleId: number | null;
	task: string;
	performedAt: string;
	/** Cents. */
	cost: number | null;
	providerId: number | null;
	notes: string | null;
	consumedItems: ConsumedItem[];
	/** Receipts and before/after photos attached to this entry. */
	attachments?: AttachmentMeta[];
	createdAt: string | null;
	updatedAt: string | null;
}

/**
 * The values OCR read off one or more receipt files, used to prefill the
 * maintenance form before an entry exists (HOME receipt capture).
 */
export interface ReceiptHints {
	task: string;
	scheduleId: number | null;
	performedAt: string;
	cost: number | null;
	notes: string | null;
	combinedText: string | null;
}

/** One file's OCR result in a receipt preview, before an entry is saved. */
export interface ReceiptOcrPreviewPage {
	filename: string | null;
	ocrStatus: OcrStatus;
	ocrText: string | null;
	/** The language this page was read in (HOME #99). */
	ocrLanguage?: string;
}

/**
 * One match from the cross-asset search (HOME #69): a maintenance entry, a
 * document/manual, a schedule, or the asset itself. The asset identity is
 * repeated so a result renders without a second lookup, and any attachments
 * that matched carry their extracted text so the scan shows beside the snippet.
 */
export interface HomeAssetSearchResult {
	kind: 'maintenance' | 'document' | 'schedule' | 'asset' | 'home' | 'note';
	assetId: number | null;
	assetName: string;
	assetCategory: AssetCategoryId;
	homeId: number | null;
	/** 'asset' for asset-anchored hits, 'home' for home-anchored ones. */
	targetType: 'asset' | 'home';
	homeName: string | null;
	identity: {
		manufacturer: string | null;
		model: string | null;
		modelYear: number | null;
		serial: string | null;
	};
	entry: {
		id: number;
		task: string;
		performedAt: string;
		cost: number | null;
		notes: string | null;
		scheduleId: number | null;
	} | null;
	schedule: {
		id: number;
		task: string;
	} | null;
	/** The matched quick note, when kind is 'note'. */
	note: { id: number; body: string; notedAt: string } | null;
	attachments: AttachmentMeta[];
	matchedIn: ('task' | 'notes' | 'ocr' | 'filename' | 'schedule' | 'asset' | 'home' | 'note')[];
	snippet: string;
}

export interface CostRollup {
	total: number | null;
	count: number;
	byYear: { year: string; total: number; count: number }[];
}

export interface AssetCare {
	today: string;
	asset: Asset;
	meters: Meter[];
	schedules: Schedule[];
	entries: MaintenanceEntry[];
	rollup: CostRollup;
	/** Every file on the asset and on its entries, newest first. */
	attachments: AttachmentMeta[];
	/** Timestamped quick notes (#127). Never counted toward lastServiced or the rollup. */
	notes?: CareNote[];
}

/** A timestamped quick note on an asset or home (#127). */
export interface CareNote {
	id: number;
	assetId: number | null;
	homeId: number | null;
	body: string;
	notedAt: string;
	createdBy: string | null;
	createdAt: string | null;
	updatedAt: string | null;
}

/** A residence's care aggregate, `GET /homes/:id/care` (#126). */
export interface HomeCare {
	today: string;
	home: {
		id: number;
		name: string;
		kind: string;
		address: string | null;
		timezone: string | null;
		isPrimary: boolean;
		picture: number | null;
		notes: string | null;
	};
	assets: Asset[];
	meters: Meter[];
	schedules: Schedule[];
	entries: MaintenanceEntry[];
	rollup: CostRollup;
	attachments: AttachmentMeta[];
	notes: CareNote[];
}

export interface DueItem {
	scheduleId: number;
	/** 'asset' or 'home' — the anchor the schedule belongs to. */
	targetType?: 'asset' | 'home';
	assetId: number | null;
	assetName: string;
	homeId: number | null;
	homeName?: string | null;
	task: string;
	state: ConditionState;
	dueAt: string | null;
	remainingDays: number | null;
	detail: string;
	season: SeasonalStatus | null;
}

// The Reports page: one bucket per local day, plus the inventory rollups that
// let a day be opened into the items behind it. Mirrors DailyReport in
// api/src/reports.ts.
export interface ReportDay {
	date: string;
	pumpedOz: number;
	formulaOz: number;
	bottleOz: number;
	bottleFedOz: number;
	/** Breast milk estimated from the family's default (issue #100); never a measurement. */
	estimatedBreastOz: number;
	/** Measured bottle + formula plus the estimated breast milk. */
	estTotalIntakeOz: number;
	used: number;
	corrected: number;
}

export interface ReportItemSeries {
	itemId: number;
	name: string;
	category: string;
	unit: string;
	daily: Record<string, number>;
}

export interface ReportCategorySeries {
	category: string;
	unit: string;
	daily: Record<string, number>;
}

export interface ReportFormulaSeries {
	itemId: number;
	name: string;
	unit: string;
	daily: Record<string, number>;
}

export interface DailyReport {
	days: ReportDay[];
	items: ReportItemSeries[];
	categories: ReportCategorySeries[];
	formulas?: ReportFormulaSeries[];
	timezone: string;
	windowDays: number;
	from: string;
	to: string;
	memberId: number | null;
}

/** A diaper pack a check-in can bill (mirrors GET /diapers/packs). */
export interface CheckinPack {
	id: number;
	name: string;
	variant: string | null;
	quantity: number | null;
}

/** One consumption rule behind a check-in prompt, for the live preview. */
export interface CheckinAffectedRule {
	itemId: number;
	itemName: string;
	variant: string | null;
	category: string;
	quantity: number;
	unit: string;
	unitsPerUse: number;
	amountPerUse: number;
	consumeCarry: number;
}

export interface CheckinPrompt {
	/** Member id for the prompt, or null for a household-level prompt. */
	subjectId: number | null;
	subjectName: string;
	/** The record-table subject id the API counts/emits against, when provided. */
	subject_id?: number | null;
	category: string;
	categoryLabel?: string;
	attrs?: Record<string, string> | null;
	loggedCount: number;
	sevenDayAvg: number;
	packs: CheckinPack[];
	defaultItemId: number | null;
	affectedRules: CheckinAffectedRule[];
}

export interface CheckinStandaloneItem {
	itemId: number;
	name: string;
	variant: string | null;
	unit: string;
	quantity: number;
}

export interface CheckinEntry {
	subjectId?: number | null;
	category: string;
	attrs?: Record<string, string> | null;
	missedCount: number;
	billedItemId?: number | null;
}

export interface CheckinItemEntry {
	itemId: number;
	usedQuantity: number;
}

export interface CheckinResponse {
	enabled: boolean;
	due: boolean;
	completedToday: boolean;
	forDate: string;
	window: 'yesterday' | 'today';
	checkInHour: number;
	prompts: CheckinPrompt[];
	standaloneItems: CheckinStandaloneItem[];
}
