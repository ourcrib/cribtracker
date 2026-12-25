// The per-member attachment browser e2e (issue #141).
//
// Three flows: the Files/Activity toggle on the member header, a standalone
// member-level upload from the browser, and the live search that scopes the
// list. Shares the serial browser session and signs out at the end.

import { test, expect, testEmail } from './fixtures';

const FIRST_NAME = 'Browser';
const LAST_NAME = 'Check';
const PASSWORD = 'e2e-pass-1234';
const CHILD = 'Milo';

test.describe.configure({ mode: 'serial' });

test('register for the browser suite', async ({ page }) => {
	await page.goto('/login');
	await page.getByRole('button', { name: 'Create an account' }).click();
	await page.fill('#reg-first', FIRST_NAME);
	await page.fill('#reg-last', LAST_NAME);
	await page.fill('#reg-email', testEmail());
	await page.fill('#reg-password', PASSWORD);
	await page.getByRole('button', { name: 'Register' }).click();
	await page.waitForURL('**/family');
});

test('browser: add a child member, then switch to the Files view', async ({ page }) => {
	await page.goto('/settings');
	await page.getByRole('button', { name: 'Members' }).click();
	await page.selectOption('#member-type-x', 'child');
	await page.selectOption('#member-stage-x', 'infant');
	await page.fill('#member-name-x', CHILD);
	await page.fill('#member-dob-x', '2026-06-01');
	await page.selectOption('#member-gender-x', 'female');
	await page.getByRole('button', { name: 'Add Family Member' }).click();
	await expect(page.getByTestId('feedback-toast')).toContainText(`${CHILD} added to the family.`);

	// Back on the family page, selecting the child, then flipping to Files.
	await page.goto('/family');
	await page.getByRole('button', { name: 'Switch person' }).click();
	await page.getByRole('listbox').getByText(CHILD).click();

	const filesToggle = page.getByTestId('member-view-files');
	await expect(filesToggle).toBeVisible();
	await filesToggle.click();

	await expect(page.getByTestId('member-attachment-browser')).toBeVisible();
});

test('browser: a standalone member upload appears and previews', async ({ page }) => {
	const browser = page.getByTestId('member-attachment-browser');
	await expect(browser).toBeVisible();

	await browser.locator('input[type="file"]').setInputFiles('tests/e2e/fixtures/notes.txt');

	// The uploaded file shows with its name, and previews in-app.
	await expect(browser.getByText('notes.txt')).toBeVisible();
	await browser.getByText('notes.txt').click();

	const viewer = page.getByTestId('attachment-viewer');
	await expect(viewer).toBeVisible();
	await expect(viewer).toContainText('CribTracker preview fixture');
	await page.keyboard.press('Escape');
});

test('browser: search filters the file list', async ({ page }) => {
	const browser = page.getByTestId('member-attachment-browser');
	await expect(browser).toBeVisible();

	const search = page.getByTestId('member-file-search');
	await search.fill('notes');
	await expect(browser.getByText('notes.txt')).toBeVisible();

	// A query that matches nothing empties the list.
	await search.fill('no-such-file');
	await expect(browser.getByText('notes.txt')).toHaveCount(0);
	await expect(browser.getByText('No files match your search.')).toBeVisible();
});

// Leave the shared session signed out for whichever spec runs next.
test('sign out after the browser suite', async ({ page }) => {
	await page.goto('/home');
	await page.getByRole('button', { name: FIRST_NAME[0], exact: true }).click();
	await page.getByRole('button', { name: 'Sign Out' }).click();
	await page.waitForURL('**/login');
});