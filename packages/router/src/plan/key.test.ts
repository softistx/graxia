import { describe, expect, test } from 'bun:test';
import { parse } from 'graphql';
import { DEFAULT_KEY_PREFIX, hasLiterals, normalize, planKey } from './key';

const keyOf = (id: string, source: string, name: string | null = null) =>
	planKey(DEFAULT_KEY_PREFIX, id, normalize(source), name);

describe('the plan key', () => {
	test('whitespace, commas and comments give the same key', () => {
		const tight = keyOf('g1', '{me{id,name}}');
		const loose = keyOf(
			'g1',
			`# who asks
			{
				me {
					id
					name # shown
				}
			}`,
		);
		expect(loose).toBe(tight);
	});

	test('a document object and its text give the same key', () => {
		const text = '{ me { id } }';
		expect(
			planKey(DEFAULT_KEY_PREFIX, 'g1', normalize(parse(text)), null),
		).toBe(keyOf('g1', text));
	});

	test('another operation name gives another key', () => {
		const text = 'query A { me { id } } query B { me { name } }';
		expect(keyOf('g1', text, 'A')).not.toBe(keyOf('g1', text, 'B'));
		expect(keyOf('g1', text, 'A')).not.toBe(keyOf('g1', text, null));
	});

	test('another document gives another key', () => {
		expect(keyOf('g1', '{ me { id } }')).not.toBe(
			keyOf('g1', '{ me { name } }'),
		);
	});

	test('another supergraph gives another key, so a swap never reads a stale plan', () => {
		expect(keyOf('g1', '{ me { id } }')).not.toBe(keyOf('g2', '{ me { id } }'));
	});

	test('every key carries the prefix, and no document text', () => {
		const key = keyOf('g1', '{ me { id } }');
		expect(key.startsWith(DEFAULT_KEY_PREFIX)).toBe(true);
		expect(key).not.toContain('me');
	});
});

describe('hasLiterals', () => {
	test('a document with a number, string, list or object of its own has literals', () => {
		for (const source of [
			'{ user(id: 1) { id } }',
			'{ user(id: "a") { id } }',
			'{ users(ids: [1]) { id } }',
			'{ users(where: { a: true }) { id } }',
		])
			expect(hasLiterals(parse(source))).toBe(true);
	});

	test('a document with variables, booleans, enums and null has none', () => {
		const source =
			'query($id: ID!) { user(id: $id, active: true, order: ASC, x: null) { id @include(if: true) } }';
		expect(hasLiterals(parse(source))).toBe(false);
	});
});
