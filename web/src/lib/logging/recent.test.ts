import { describe, expect, it } from 'vitest';
import { apiError } from './recent';

describe('apiError', () => {
	it('returns an ordinary API error string', () => {
		expect(apiError({ response: { data: { error: 'Item not found' } } }, 'Failed')).toBe('Item not found');
	});

	it('returns the first zod issue instead of an object', () => {
		const err = {
			response: {
				data: {
					error: {
						issues: [{ message: 'Use either a logged event or a cadence, not both' }],
						name: 'ZodError',
					},
				},
			},
		};
		expect(apiError(err, 'Failed')).toBe('Use either a logged event or a cadence, not both');
	});

	it('falls back when the response has no usable message', () => {
		expect(apiError({ response: { data: { error: { issues: [] } } } }, 'Failed')).toBe('Failed');
		expect(apiError(undefined, 'Failed')).toBe('Failed');
	});
});
