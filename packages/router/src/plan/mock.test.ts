import { describe, expect, test } from 'bun:test';
import { buildSchema, type GraphQLInputObjectType } from 'graphql';
import { mockInput } from './mock';

describe('mockInput', () => {
	const schema = buildSchema(`
		input F { children: [F!]! name: String! }
		input G { next: G! id: ID! }
		input Opt { tag: String }
		type Query { a(f: F, g: G, o: Opt): Int }
	`);
	const argType = (name: string) => {
		const arg = schema
			.getQueryType()
			?.getFields()
			['a']?.args.find((a) => a.name === name);
		if (!arg) throw new Error(name);
		return arg.type;
	};

	test('a required list of a recursive input is empty', () => {
		expect(mockInput(schema, argType('f'))).toEqual({
			children: [],
			name: expect.any(String),
		});
	});

	test('a required object that nests itself stops at a depth', () => {
		let value = mockInput(schema, argType('g')) as Record<string, unknown>;
		let depth = 0;
		while (value['next']) {
			value = value['next'] as Record<string, unknown>;
			depth += 1;
		}
		expect(depth).toBeGreaterThan(0);
		expect(depth).toBeLessThan(10);
	});

	test('an optional field is left out', () => {
		expect(mockInput(schema, argType('o'))).toEqual({});
		const input = schema.getType('Opt') as GraphQLInputObjectType;
		expect(Object.keys(input.getFields())).toEqual(['tag']);
	});
});
