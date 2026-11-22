import { describe, expect, test } from 'bun:test';
import { EXAMPLE_KEY, keyFromEnv } from './keys';

describe('keyFromEnv', () => {
	test('refuses to start in production without a secret, an empty one included', () => {
		expect(() => keyFromEnv({ NODE_ENV: 'production' })).toThrow(
			'SUBGRAPH_SECRET',
		);
		expect(() =>
			keyFromEnv({ NODE_ENV: 'production', SUBGRAPH_SECRET: '' }),
		).toThrow('SUBGRAPH_SECRET');
	});

	test('returns the secret in production', () => {
		const secret = 's'.repeat(40);
		expect(
			keyFromEnv({
				NODE_ENV: 'production',
				SUBGRAPH_SECRET: secret,
				SUBGRAPH_KID: 'k1',
			}),
		).toEqual({ kid: 'k1', secret });
	});

	test('falls back to the public example key in development', () => {
		expect(keyFromEnv({ NODE_ENV: 'development' })).toBe(EXAMPLE_KEY);
		expect(keyFromEnv({})).toBe(EXAMPLE_KEY);
	});
});
