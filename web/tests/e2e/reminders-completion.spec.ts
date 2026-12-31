// The compact reminder-completion flow (issue #145).
//
// Registers its own account and walks the journey end to end: a manual chore
// reminder appears as a single compact red row on /family and as an actionable
// row in the red firing block on /notifications, "Done" records a completion
// that surfaces immediately in the slim collapsible "Completed" summary bar
// (with caregiver attribution inside the expanded history), and "Undo" restores
// the overdue state.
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

test('creating a manual chore reminder surfaces it in the compact red banner and firing block', async ({ page }) => {
	await page.goto('/notifications');

	// The ActivityRules builder is collapsed behind Add rule; open it and create
	// a manual interval chore.
	await page.getByTestId('activity-rules').getByRole('button', { name: 'Add rule' }).click();
	await page.selectOption('#ar-kind', 'interval');
	await page.fill('#ar-amount', '7');
	await page.fill('#ar-cat2', CHORE);
	await page.getByRole('button', { name: 'Add', exact: true }).click();

	// The rule row now carries the chore with a single Edit button.
	await expect(page.getByText(`${CHORE} — every 7d`)).toBeVisible();

	// The compact red /family banner renders one tight row with a Done button.
	await page.goto('/family');
	await expect(page.getByTestId('reminders-banner')).toBeVisible();
	await expect(page.getByTestId('reminders-banner').getByRole('button', { name: 'Done' })).toBeVisible();
});

test('Done marks complete, the Completed bar shows the latest, and Undo restores it', async ({ page }) => {
	await page.goto('/notifications');

	// Complete it from the red firing block.
	const firing = page.getByTestId('firing-list');
	await expect(firing.getByText(CHORE, { exact: false })).toBeVisible();
	await firing.locator('li').filter({ hasText: CHORE }).getByRole('button', { name: 'Done' }).click();

	// The firing row leaves; the slim "Completed" bar now shows the latest.
	await expect(firing.getByText(CHORE, { exact: false })).toHaveCount(0);
	const toggle = page.getByTestId('completed-toggle');
	await expect(toggle).toContainText('Latest:');
	await expect(toggle).toContainText(CHORE);

	// Expand the history and confirm caregiver attribution.
	await toggle.click();
	const history = page.getByTestId('completed-history');
	await expect(history.getByText(CHORE)).toBeVisible();
	await expect(history.locator('li').filter({ hasText: CHORE }).getByText(/by /)).toBeVisible();

	// Undo restores the overdue firing notification.
	await history.locator('li').filter({ hasText: CHORE }).getByRole('button', { name: 'Undo' }).click();
	await expect(page.getByTestId('firing-list').getByText(CHORE, { exact: false })).toBeVisible();
});
