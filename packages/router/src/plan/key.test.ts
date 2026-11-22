import { describe, expect, test } from 'bun:test';
import { parse } from 'graphql';
import { KEY_PREFIX, normalize, planKey } from './key';

const keyOf = (id: string, source: string, name: string | null = null) =>
	planKey(id, normalize(source), name);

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
		expect(planKey('g1', normalize(parse(text)), null)).toBe(keyOf('g1', text));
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
		expect(key.startsWith(KEY_PREFIX)).toBe(true);
		expect(key).not.toContain('me');
	});
});
