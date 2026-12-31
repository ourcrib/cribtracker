// The compact reminder-completion flow (issue #145).
//
// Registers its own account and walks the journey end to end: a manual chore
// reminder appears as a single compact row on /family and as an actionable row
// on /notifications, "Done" records a completion that surfaces in "Recently
// completed" and the Completed history tab with caregiver attribution, and
// "Undo" restores the overdue state. Also asserts the ActivityRules builder
// starts collapsed behind an Add rule button.
import { test, expect, testEmail } from './fixtures';

const PASSWORD = 'e2e-pass-1234';
const CHORE = 'Sterilize bottles';

test.describe.configure({ mode: 'serial' });

test('registers a fresh account for the reminder flow', async ({ page }) => {
	await page.goto('/login');
	await page.getByRole('button', { name: 'Create an account' }).click();
	await page.fill('#reg-first', 'Reminder');
	await page.fill('#reg-last', 'Tester');
	await page.fill('#reg-email', testEmail());
	await page.fill('#reg-password', PASSWORD);
	await page.getByRole('button', { name: 'Register' }).click();
	await page.waitForURL('**/family');
	await expect(page.getByRole('button', { name: 'Switch person' })).toBeVisible();
});

test('ActivityRules builder starts collapsed behind Add rule', async ({ page }) => {
	await page.goto('/notifications');
	await page.getByRole('tab', { name: 'Rules' }).click();
	await expect(page.getByTestId('activity-rules')).toBeVisible();
	// The builder form is hidden until Add rule is pressed.
	await expect(page.getByLabel('Kind')).toHaveCount(0);
	await page.getByRole('button', { name: 'Add rule' }).first().click();
	await expect(page.getByLabel('Kind')).toBeVisible();
	await page.getByRole('button', { name: 'Cancel' }).first().click();
	await expect(page.getByLabel('Kind')).toHaveCount(0);
});

test('creating a manual chore reminder surfaces it in the compact banner and firing list', async ({ page }) => {
	await page.goto('/notifications');
	await page.getByRole('tab', { name: 'Rules' }).click();
	await page.getByRole('button', { name: 'Add rule' }).first().click();

	await page.selectOption('#ar-kind', 'interval');
	await page.fill('#ar-amount', '7');
	await page.fill('#ar-cat2', CHORE);
	await page.getByRole('button', { name: 'Add', exact: true }).click();

	// The rule list now carries the chore.
	await expect(page.getByText(`${CHORE} — every 7d`)).toBeVisible();

	// The /family banner renders one compact row with an inline Done.
	await page.goto('/family');
	await expect(page.getByTestId('reminders-banner')).toBeVisible();
	await expect(page.getByTestId('reminders-banner').getByText(CHORE, { exact: false })).toBeVisible();
	await expect(page.getByTestId('reminders-banner').getByRole('button', { name: 'Done' })).toBeVisible();
});

test('Done marks complete, surfaces in Recently completed, and Undo restores it', async ({ page }) => {
	// Complete it from the firing list on /notifications.
	await page.goto('/notifications');
	const firing = page.getByTestId('firing-list');
	await expect(firing.getByText(CHORE, { exact: false })).toBeVisible();

	await firing.locator('li').filter({ hasText: CHORE }).getByRole('button', { name: 'Done' }).click();

	// The firing row leaves; the Recently completed strip shows it with Undo.
	await expect(firing.getByText(CHORE, { exact: false })).toHaveCount(0);
	await expect(page.getByText('Recently completed')).toBeVisible();
	const recent = page.getByText(`✓ ${CHORE}`).last();
	await expect(recent).toBeVisible();

	// The Completed tab records it with caregiver attribution.
	await page.getByRole('tab', { name: 'Completed' }).click();
	const history = page.getByTestId('completed-history');
	await expect(history.getByText(CHORE)).toBeVisible();
	await expect(history.locator('li').filter({ hasText: CHORE }).getByText(/by /)).toBeVisible();

	// Undo restores the overdue firing notification.
	await history.locator('li').filter({ hasText: CHORE }).getByRole('button', { name: 'Undo' }).click();
	await page.getByRole('tab', { name: 'Active' }).click();
	await expect(page.getByTestId('firing-list').getByText(CHORE, { exact: false })).toBeVisible();
});
