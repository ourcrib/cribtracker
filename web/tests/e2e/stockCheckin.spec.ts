// The daily stock check-in e2e (issue #137).
//
// Regression for the Svelte 4 reactivity bug in StockCheckinSheet: clicking
// the `+`/`−` steppers must update the on-screen count, the live deduction
// preview must follow it, and saving must submit. Shares the serial browser
// session the other specs use, seeds its own minimal family state through the
// API, and signs out at the end.

import { test, expect, testEmail } from './fixtures';

const FIRST_NAME = 'Stock';
const LAST_NAME = 'Checkin';
const PASSWORD = 'e2e-pass-1234';

test.describe.configure({ mode: 'serial' });

test('register for the stock check-in suite', async ({ page }) => {
	await page.goto('/login');
	await page.getByRole('button', { name: 'Create an account' }).click();
	await page.fill('#reg-first', FIRST_NAME);
	await page.fill('#reg-last', LAST_NAME);
	await page.fill('#reg-email', testEmail());
	await page.fill('#reg-password', PASSWORD);
	await page.getByRole('button', { name: 'Register' }).click();
	await page.waitForURL('**/family');
});

test('checkin: seed a child, a diaper stock rule and an always-due check-in', async ({ page }) => {
	await page.evaluate(async () => {
		const token = localStorage.getItem('token');
		const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

		const familiesRes = await fetch('/api/v1/families', { headers });
		const familiesBody = await familiesRes.json();
		const familyId = familiesBody.families[0].familyId;

		const memberRes = await fetch(`/api/v1/families/${familyId}/members`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ name: 'Maya', birthDate: '2026-01-01T00:00:00.000Z', gender: 'female' }),
		});
		const memberBody = await memberRes.json();
		const memberId = memberBody.member.id;

		const itemRes = await fetch('/api/v1/inventory', {
			method: 'POST',
			headers,
			body: JSON.stringify({
				memberId,
				name: 'Diapers',
				category: 'diapers',
				quantity: 20,
				unit: 'count',
				consumptionRule: { sourceCategory: 'diapers', unitsPerUse: 1, amountPerUse: 1 },
			}),
		});
		if (!itemRes.ok) throw new Error(`Could not seed inventory item: ${itemRes.status}`);

		const settingsRes = await fetch(`/api/v1/families/${familyId}/settings`, {
			method: 'PUT',
			headers,
			body: JSON.stringify({ stockCheckinHour: 0 }),
		});
		if (!settingsRes.ok) throw new Error(`Could not set check-in hour: ${settingsRes.status}`);
	});
});

test('checkin: steppers update the count, preview and save', async ({ page }) => {
	await page.goto('/inventory');

	// The sheet auto-opens on /inventory when the check-in is due with content.
	await expect(page.getByTestId('checkin-submit')).toBeVisible();

	const count = page.locator('[data-testid^="checkin-count-"]').first();
	await expect(count).toHaveText('0');

	const plus = page.getByRole('button', { name: /Increase missed count/ }).first();
	await plus.click();
	await expect(count).toHaveText('1');

	await plus.click();
	await expect(count).toHaveText('2');

	const minus = page.getByRole('button', { name: /Decrease missed count/ }).first();
	await minus.click();
	await expect(count).toHaveText('1');

	// Back to 2 so the deduction preview renders and the submit label changes.
	await plus.click();
	await expect(count).toHaveText('2');

	await expect(page.getByTestId('checkin-preview')).toContainText('Deducts');

	const submit = page.getByTestId('checkin-submit');
	await expect(submit).toHaveText('Save estimate');
	await submit.click();

	// A successful submit closes the sheet.
	await expect(submit).toBeHidden();
});

// Leave the shared session signed out for whichever spec runs next.
test('sign out after the stock check-in suite', async ({ page }) => {
	await page.goto('/home');
	await page.getByRole('button', { name: FIRST_NAME[0], exact: true }).click();
	await page.getByRole('button', { name: 'Sign Out' }).click();
	await page.waitForURL('**/login');
});
