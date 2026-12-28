import { test, expect, testEmail } from './fixtures';

const PASSWORD = 'e2e-pass-1234';

test.describe.configure({ mode: 'serial' });

// The worker shares one page across specs; do not leak the mobile viewport.
test.afterEach(async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 720 });
});

test('inventory setup: register', async ({ page }) => {
	await page.goto('/login');
	await page.getByRole('button', { name: 'Create an account' }).click();
	await page.fill('#reg-first', 'Inventory');
	await page.fill('#reg-last', 'Setup');
	await page.fill('#reg-email', testEmail());
	await page.fill('#reg-password', PASSWORD);
	await page.getByRole('button', { name: 'Register' }).click();
	await page.waitForURL('**/family');
});

test('inventory setup: backdated daily item keeps its correction when edited', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/inventory');
	await page.getByRole('button', { name: '+ Add item', exact: true }).click();
	await page.fill('#inv-name', 'Dog Food');
	await page.fill('#inv-category', 'pet_food');
	await page.fill('#inv-variant', 'Acana');
	await expect(page.getByLabel('Subtract this when I log an activity')).not.toBeChecked();
	await page.fill('#inv-qty', '92');
	await page.fill('#inv-unit', 'cups');
	await page.fill('#inv-consume-qty', '4');
	await page.fill('#inv-consume', '1');
	const startedAt = await page.evaluate(() => {
		const d = new Date(Date.now() - 2 * 86400000);
		const pad = (n: number) => String(n).padStart(2, '0');
		return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
	});
	await page.fill('#inv-consume-start', startedAt);
	await page.fill('#inv-notes', 'Keep the bin sealed');
	await page.getByRole('button', { name: 'Add item', exact: true }).click();
	await expect(page.getByTestId('inventory-item-form')).toBeHidden();

	const card = page.locator('[data-testid^="inventory-card-"]').filter({ hasText: 'Dog Food' });
	await expect(card.locator('.text-2xl').first()).toHaveText('84');
	await page.getByRole('button', { name: 'Manage Dog Food', exact: true }).click();
	await expect(page.getByTestId('consumption-details')).toContainText('4 cups/day');
	await expect(page.getByTestId('consumption-details')).toContainText('Started');
	await expect(page.getByTestId('consumption-details')).toContainText('Projected runout');

	await page.fill('#recount-onhand', '76');
	await page.fill('#recount-note', 'Already used before setup');
	await page.getByRole('button', { name: 'Save count', exact: true }).click();
	await expect(card.locator('.text-2xl').first()).toHaveText('76');

	await page.getByRole('button', { name: 'Manage Dog Food', exact: true }).click();
	await page.getByRole('button', { name: 'Edit settings', exact: true }).click();
	await expect(page.locator('#inv-unit')).toHaveValue('cups');
	await expect(page.locator('#inv-consume')).toHaveValue('1');
	await expect(page.locator('#inv-consume-start')).toHaveValue(startedAt);
	await page.fill('#inv-variant', 'Acana large breed');
	await page.fill('#inv-lead', '7');
	await page.getByRole('button', { name: 'Save settings', exact: true }).click();
	await expect(page.getByTestId('inventory-item-form')).toBeHidden();
	await expect(page.getByTestId('consumption-details')).toContainText('4 cups/day');
	await expect(card.locator('.text-2xl').first()).toHaveText('76');

	const ledger = await page.evaluate(async () => {
		const headers = { Authorization: `Bearer ${localStorage.getItem('token')}` };
		const list = await (await fetch('/api/v1/inventory', { headers })).json();
		const item = list.items.find((i: any) => i.name === 'Dog Food');
		const adjustments = await (await fetch(`/api/v1/inventory/${item.id}/adjustments`, { headers })).json();
		return { item, adjustments: adjustments.adjustments };
	});
	expect(ledger.item.variant).toBe('Acana large breed');
	expect(ledger.item.quantity).toBe(76);
	expect(ledger.adjustments.some((a: any) => a.reason === 'correction' && Number(a.change) === -8)).toBe(true);

	await page.getByRole('button', { name: 'Edit settings', exact: true }).click();
	await page.fill('#inv-consume-qty', '1.5');
	await page.getByRole('button', { name: 'Save settings', exact: true }).click();
	await expect(page.getByTestId('consumption-details')).toContainText('1.5 cups/day');
	await expect(card.locator('.text-2xl').first()).toHaveText('76');
});

test('inventory setup: unrelated edits preserve multi-value activity rules', async ({ page }) => {
	await page.goto('/inventory');
	const itemId = await page.evaluate(async () => {
		const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` };
		const res = await fetch('/api/v1/inventory', {
			method: 'POST', headers,
			body: JSON.stringify({
				name: 'Formula Can', category: 'formula', quantity: 10, unit: 'oz',
				consumptionRule: {
					sourceCategory: 'feeds', match: 'all',
					conditions: [{ attr: 'type', values: ['bottle', 'formula'] }],
					unitsPerUse: 1, amountPerUse: 1, amountAttr: 'amountOz',
				},
			}),
		});
		const body = await res.json();
		return body.item.id as number;
	});
	await page.reload();
	await page.getByRole('button', { name: 'Manage Formula Can', exact: true }).click();
	await page.getByRole('button', { name: 'Edit settings', exact: true }).click();
	await page.fill('#inv-name', 'Formula Can Renamed');
	await page.getByRole('button', { name: 'Save settings', exact: true }).click();
	await expect(page.getByTestId('inventory-item-form')).toBeHidden();

	const item = await page.evaluate(async (id) => {
		const headers = { Authorization: `Bearer ${localStorage.getItem('token')}` };
		const list = await (await fetch('/api/v1/inventory', { headers })).json();
		return list.items.find((i: any) => i.id === id);
	}, itemId);
	expect(item.name).toBe('Formula Can Renamed');
	expect(item.consumptionRule.conditions.find((c: any) => c.attr === 'type').values).toEqual(['bottle', 'formula']);
	expect(item.consumptionRule.amountAttr).toBe('amountOz');
});

test('inventory setup: validation details stay beside Save and drafts reset', async ({ page }) => {
	await page.goto('/inventory');
	await page.getByRole('button', { name: '+ Add item', exact: true }).click();
	await expect(page.locator('#inv-consume')).toHaveValue('');
	await expect(page.locator('#inv-expiry')).toHaveValue('');
	await page.fill('#inv-name', 'Invalid item');
	await page.fill('#inv-category', 'pet_food');
	await page.locator('#inv-category').blur();
	await page.fill('#inv-consume', '1');
	await page.fill('#inv-consume-qty', '0');
	await page.getByRole('button', { name: 'Add item', exact: true }).click();
	await expect(page.getByTestId('inventory-save-error')).toHaveText('Use an amount greater than zero for each consumption interval.');
	await page.fill('#inv-consume-qty', '1');
	await page.route('**/api/v1/inventory', async (route) => {
		if (route.request().method() !== 'POST') return route.continue();
		await route.fulfill({
			status: 400,
			contentType: 'application/json',
			body: JSON.stringify({ error: { issues: [{ message: 'Use either a logged event or a cadence, not both' }], name: 'ZodError' } }),
		});
	});
	await page.getByRole('button', { name: 'Add item', exact: true }).click();
	await expect(page.getByTestId('inventory-save-error')).toHaveText('Use either a logged event or a cadence, not both');
	await expect(page.getByTestId('inventory-item-form')).toBeVisible();
	await page.unroute('**/api/v1/inventory');
});

test('inventory setup: sign out', async ({ page }) => {
	await page.goto('/home');
	await page.getByRole('button', { name: 'I', exact: true }).click();
	await page.getByRole('button', { name: 'Sign Out' }).click();
	await page.waitForURL('**/login');
});
