// The in-app attachment viewer e2e (issue #133).
//
// Tapping a stored file must open the preview dialog, not silently download
// it, and the Download button inside the dialog is the one action that saves
// bytes. Shares the serial browser session the other specs use and signs out
// at the end. It builds its own asset (the same minimal flow care.spec walks)
// so it is self-contained.

import { test, expect, testEmail } from './fixtures';

const FIRST_NAME = 'Viewer';
const LAST_NAME = 'Check';
const PASSWORD = 'e2e-pass-1234';

test.describe.configure({ mode: 'serial' });

test('register for the viewer suite', async ({ page }) => {
	await page.goto('/login');
	await page.getByRole('button', { name: 'Create an account' }).click();
	await page.fill('#reg-first', FIRST_NAME);
	await page.fill('#reg-last', LAST_NAME);
	await page.fill('#reg-email', testEmail());
	await page.fill('#reg-password', PASSWORD);
	await page.getByRole('button', { name: 'Register' }).click();
	await page.waitForURL('**/family');
});

test('viewer: add an asset and reach its files gallery', async ({ page }) => {
	await page.goto('/assets');
	await page.getByRole('button', { name: '+ Add asset' }).click();
	await page.getByPlaceholder('The Mazda').fill('The Mazda');
	await page.getByRole('button', { name: 'Add asset', exact: true }).click();

	await page.getByRole('link', { name: 'Care & history' }).first().click();
	await expect(page.getByTestId('asset-detail')).toBeVisible();
	// The asset's own "Files" gallery (not the picture cover, not an entry's).
	await expect(page.locator('[data-testid^="attachments-asset-"]')).toBeVisible();
});

test('viewer: an image thumbnail previews in-app and does not auto-download', async ({ page }) => {
	const gallery = page.locator('[data-testid^="attachments-asset-"]');

	// Count any browser download: clicking the thumbnail must not cause one.
	let downloads = 0;
	page.on('download', () => {
		downloads += 1;
	});

	await gallery.locator('input[type="file"]').setInputFiles('tests/e2e/fixtures/home.png');
	const thumb = gallery.locator('img');
	await expect(thumb).toBeVisible();
	await expect(thumb.first()).toHaveJSProperty('naturalWidth', 1);

	await thumb.first().click();

	const viewer = page.getByTestId('attachment-viewer');
	await expect(viewer).toBeVisible();
	await expect(viewer.locator('img')).toBeVisible();
	expect(downloads).toBe(0);
});

test('viewer: the Download button is the action that saves the file', async ({ page }) => {
	const viewer = page.getByTestId('attachment-viewer');
	await expect(viewer).toBeVisible();

	const downloadPromise = page.waitForEvent('download');
	await viewer.getByTestId('attachment-viewer-download').click();
	const download = await downloadPromise;
	expect(download.suggestedFilename()).toBe('home.png');

	// Dismiss the dialog so the shared session is clear for the next test.
	await page.keyboard.press('Escape');
	await expect(viewer).toHaveCount(0);
});

test('viewer: a non-image file becomes a card, and previews as text', async ({ page }) => {
	const gallery = page.locator('[data-testid^="attachments-asset-"]');

	await gallery.locator('input[type="file"]').setInputFiles('tests/e2e/fixtures/notes.txt');

	// The non-image file renders as a tactile card carrying its name, not a
	// bare underlined text string.
	const card = gallery.locator('button', { hasText: 'notes.txt' });
	await expect(card).toBeVisible();

	await card.click();
	const viewer = page.getByTestId('attachment-viewer');
	await expect(viewer).toBeVisible();
	// The text is read inline, so the preview shows the file's own words.
	await expect(viewer).toContainText('CribTracker preview fixture');
});

// Leave the shared session signed out for whichever spec runs next.
test('sign out after the viewer suite', async ({ page }) => {
	await page.goto('/home');
	await page.getByRole('button', { name: FIRST_NAME[0], exact: true }).click();
	await page.getByRole('button', { name: 'Sign Out' }).click();
	await page.waitForURL('**/login');
});
