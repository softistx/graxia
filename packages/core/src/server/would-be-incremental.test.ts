import { describe, expect, test } from 'bun:test';
import { parse } from 'graphql';
import { wouldBeIncremental } from './would-be-incremental';

const check = (
	query: string,
	variableValues?: Record<string, unknown>,
	operationName?: string,
) =>
	wouldBeIncremental({
		schema: undefined as never,
		document: parse(query),
		variableValues,
		operationName,
	});

describe('wouldBeIncremental', () => {
	test('a literal @defer and @stream are active', () => {
		expect(check('{ a { ... @defer { b } } }')).toBe(true);
		expect(check('{ a @stream }')).toBe(true);
		expect(check('{ a }')).toBe(false);
	});

	test('a non-boolean variable is undecidable, not refused', () => {
		expect(
			check('query Q($d: Boolean) { a { ... @defer(if: $d) { b } } }', {
				d: 'yes',
			}),
		).toBe(false);
	});

	test('an explicit null variable is undecidable, not refused', () => {
		expect(
			check('query Q($d: Boolean) { a { ... @defer(if: $d) { b } } }', {
				d: null,
			}),
		).toBe(false);
	});

	test('a null default is undecidable, not refused', () => {
		expect(
			check('query Q($d: Boolean = null) { a { ... @defer(if: $d) { b } } }'),
		).toBe(false);
	});

	test('a boolean default is honoured, and no default means the directive default', () => {
		expect(
			check('query Q($d: Boolean = true) { a { ... @defer(if: $d) { b } } }'),
		).toBe(true);
		expect(
			check('query Q($d: Boolean = false) { a { ... @defer(if: $d) { b } } }'),
		).toBe(false);
		expect(
			check('query Q($d: Boolean) { a { ... @defer(if: $d) { b } } }'),
		).toBe(true);
	});

	test('an unknown operationName is not refused', () => {
		expect(check('query A { a { ... @defer { b } } }', {}, 'Z')).toBe(false);
	});

	test('a fragment cycle ends', () => {
		expect(
			check(
				'{ a { ...F } } fragment F on T { b { ...G } } fragment G on T { c { ...F } }',
			),
		).toBe(false);
		expect(
			check(
				'{ a { ...F } } fragment F on T { b { ...G } } fragment G on T { c { ...F } ... @defer { d } }',
			),
		).toBe(true);
	});

	test('@include(if: false) and @skip(if: true) hide the directive', () => {
		expect(check('{ a { ... @defer @include(if: false) { b } } }')).toBe(false);
		expect(check('{ a { ... @defer @skip(if: true) { b } } }')).toBe(false);
		expect(check('{ a { ... @defer @include(if: true) { b } } }')).toBe(true);
	});

	test('@include / @skip on an undecidable variable are not walked', () => {
		expect(
			check(
				'query Q($i: Boolean) { a { ... @defer @include(if: $i) { b } } }',
				{ i: 'x' },
			),
		).toBe(false);
		expect(
			check('query Q($s: Boolean) { a { ... @defer @skip(if: $s) { b } } }', {
				s: null,
			}),
		).toBe(false);
	});
});
