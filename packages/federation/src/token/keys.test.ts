import { describe, expect, test } from 'bun:test';
import { GraxiaConfigError } from '@softistx/graxia';
import { assertSigningKey, type SubgraphKey } from './index';

const key: SubgraphKey = { kid: '2026-11', secret: 'a'.repeat(32) };

describe('assertSigningKey', () => {
	test('accepts a key, and a key set by its current key', () => {
		expect(() => assertSigningKey(key)).not.toThrow();
		expect(() =>
			assertSigningKey({ kid: 'bytes', secret: new Uint8Array(32) }),
		).not.toThrow();
		// Only `current` signs: a caller never signs with `previous`.
		expect(() =>
			assertSigningKey({
				current: key,
				previous: { kid: 'old', secret: 'short' },
			}),
		).not.toThrow();
	});

	test.each([
		[
			{ kid: '2026-11', secret: 'too short' },
			'The secret of the subgraph key "2026-11" must be at least 32 bytes; generate one with crypto.getRandomValues(new Uint8Array(32)).',
		],
		[
			{ current: { kid: '2026-11', secret: new Uint8Array(31) } },
			'The secret of the subgraph key "2026-11" must be at least 32 bytes; generate one with crypto.getRandomValues(new Uint8Array(32)).',
		],
		[
			{ kid: 'two\nlines', secret: 'a'.repeat(32) },
			'A subgraph key needs a "kid": one line of 1 to 128 characters, such as "2026-11".',
		],
		[
			'a'.repeat(32),
			'A signing key must be a subgraph key, { kid, secret }, or a key set, { current, previous? }.',
		],
	])('refuses %j', (value, message) => {
		expect(() => assertSigningKey(value as SubgraphKey)).toThrow(
			new GraxiaConfigError(message),
		);
	});
});
