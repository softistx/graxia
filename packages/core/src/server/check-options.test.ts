import { describe, expect, test } from 'bun:test';
import { GraxiaConfigError } from '../errors/config-error';
import { createSchema } from '../schema/create-schema';
import { checkGraxiaOptions } from './check-options';
import { createGraxia } from './create-graxia';

const schema = createSchema()({ typeDefs: 'type Query { a: String }' });

function messageOf(run: () => unknown): string {
	try {
		run();
	} catch (error) {
		expect(error).toBeInstanceOf(GraxiaConfigError);
		return (error as Error).message;
	}
	throw new Error('did not throw');
}

describe('checkGraxiaOptions', () => {
	test('accepts valid options, with or without a schema', () => {
		expect(() => checkGraxiaOptions({})).not.toThrow();
		expect(() =>
			checkGraxiaOptions({ path: '/api', limits: { bodyBytes: 10 }, schema }),
		).not.toThrow();
	});

	test.each([
		['path', { path: 'graphql' }],
		['limits', { limits: { bodyBytes: 0 } }],
		['batching', { batching: { limit: 0 } }],
	])('a bad %s throws the message createGraxia throws', (_name, bad) => {
		const checked = messageOf(() => checkGraxiaOptions(bad));
		const created = messageOf(() => createGraxia({ schema, ...bad }));
		expect(checked).toBe(created);
	});

	test('the cost limit passes without a schema', () => {
		expect(() =>
			checkGraxiaOptions({ limits: { cost: { max: 10 } } }),
		).not.toThrow();
	});

	test('a schema with its own @cost throws the same message from both', () => {
		const clash = createSchema()({
			typeDefs:
				'directive @cost(weight: String) on FIELD_DEFINITION\ntype Query { a: String @cost(weight: "1") }',
		});
		const options = { schema: clash, limits: { cost: { max: 10 } } };
		const checked = messageOf(() => checkGraxiaOptions(options));
		expect(checked).toContain('@cost');
		expect(checked).toBe(messageOf(() => createGraxia(options)));
	});

	test.each([
		['trustedDocuments', { trustedDocuments: 1 }],
		['telemetry', { telemetry: 1 }],
	])('a bad %s gives the same message from both', (_n, bad) => {
		const checked = messageOf(() => checkGraxiaOptions(bad as never));
		expect(checked).toBe(
			messageOf(() => createGraxia({ schema, ...bad } as never)),
		);
	});

	test('a duplicate plugin name throws', () => {
		expect(() =>
			checkGraxiaOptions({ plugins: [{ name: 'a' }, { name: 'a' }] }),
		).toThrow(/Duplicate plugin name "a"/);
	});

	test('never runs a plugin setup', () => {
		let calls = 0;
		checkGraxiaOptions({
			plugins: [
				{
					name: 'spy',
					setup() {
						calls++;
					},
				},
			],
		});
		expect(calls).toBe(0);
	});
});
