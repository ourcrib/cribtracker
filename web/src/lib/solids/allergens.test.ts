// web/src/lib/solids/allergens.test.ts
import { describe, it, expect } from 'vitest';
import { allergenSpacingNotice, type AllergenState } from './allergens';

const state = (id: string, status: AllergenState['status']): AllergenState => ({ id, status, exposureCount: status === 'not_started' ? 0 : 1 });

describe('allergenSpacingNotice', () => {
	it('is silent for a plate with no major allergens', () => {
		expect(allergenSpacingNotice(['avocado'], [])).toBeNull();
	});

	it('warns when two unintroduced major allergens share a plate', () => {
		const notice = allergenSpacingNotice(
			['peanut', 'egg'],
			[state('peanut', 'not_started'), state('egg', 'not_started')],
		);
		expect(notice).toContain('Two unintroduced major allergens');
	});

	it('does not warn when both allergens are already cleared', () => {
		const notice = allergenSpacingNotice(
			['peanut', 'egg'],
			[state('peanut', 'cleared'), state('egg', 'cleared')],
		);
		expect(notice).toBeNull();
	});

	it('warns when a new allergen is added while another is watching', () => {
		const notice = allergenSpacingNotice(
			['sesame'],
			[state('peanut', 'watching'), state('sesame', 'not_started')],
		);
		expect(notice).toContain('still watching Peanut');
	});

	it('does not warn for a single new allergen with nothing watching', () => {
		const notice = allergenSpacingNotice(
			['sesame'],
			[state('sesame', 'not_started'), state('peanut', 'cleared')],
		);
		expect(notice).toBeNull();
	});

	it('ignores non-major allergens on the plate', () => {
		const notice = allergenSpacingNotice(
			['avocado', 'banana'],
			[],
		);
		expect(notice).toBeNull();
	});
});