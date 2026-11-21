import { describe, expect, test } from 'bun:test';
import { type GraphQLSchema, printSchema, Source } from 'graphql';
import { apiSchemaFromSupergraph } from './api-schema';
import { composeSupergraph } from './compose';
import { COMPOSABLE, subgraph } from './fixtures.test-util';
import type { ApiSchemaError } from './types';

const supergraphOf = async (imports: string, body: string): Promise<string> => {
	const result = await composeSupergraph([subgraph('products', imports, body)]);
	if (!result.ok) throw new Error(result.errors[0]?.message);
	return result.supergraphSdl;
};

const apiOf = (sdl: string | Source): GraphQLSchema => {
	const result = apiSchemaFromSupergraph(sdl);
	if (!result.ok) throw new Error(result.errors[0]?.message);
	return result.schema;
};

const errorsOf = (sdl: string | Source): readonly ApiSchemaError[] => {
	const result = apiSchemaFromSupergraph(sdl);
	if (result.ok) throw new Error('expected an SDL that is refused');
	expect(result.schema).toBeUndefined();
	return result.errors;
};

describe('the API schema of a supergraph', () => {
	test('has the types and fields of the subgraphs, and none of the join and link machinery', async () => {
		const result = await composeSupergraph(COMPOSABLE);
		if (!result.ok) throw new Error('expected a supergraph');
		expect(result.supergraphSdl).toContain('join__Graph');
		const api = apiSchemaFromSupergraph(result.supergraphSdl);
		expect(api.errors).toBeUndefined();
		expect(printSchema(apiOf(result.supergraphSdl))).toBe(
			`type Query {
  product(id: ID!): Product
}

type Product {
  id: ID!
  name: String
  reviews: [String!]!
}`,
		);
	});

	test('leaves out the directives of the other linked specifications, such as @tag', async () => {
		const sdl = await supergraphOf(
			'"@key", "@tag"',
			'type Query { name: String @tag(name: "public") }',
		);
		expect(sdl).toContain('directive @tag');
		expect(printSchema(apiOf(sdl))).toBe('type Query {\n  name: String\n}');
	});

	test('leaves out what @inaccessible hides: a type, a field, an argument, an enum value, an input field, a union member', async () => {
		const sdl = await supergraphOf(
			'"@key", "@inaccessible"',
			`type Query {
  product(id: ID!, secret: String @inaccessible): Product
  search(filter: Filter): [Result!]!
  hidden: Hidden @inaccessible
}
type Product @key(fields: "id") {
  id: ID!
  kind: Kind
  cost: Int @inaccessible
}
type Hidden @inaccessible { a: Int }
union Result = Product | Hidden
enum Kind { PUBLIC INTERNAL @inaccessible }
input Filter { text: String, internal: Boolean @inaccessible }`,
		);
		const printed = printSchema(apiOf(sdl));
		expect(printed).toContain('product(id: ID!): Product');
		expect(printed).toContain('union Result = Product\n');
		expect(printed).toContain('enum Kind {\n  PUBLIC\n}');
		expect(printed).toContain('input Filter {\n  text: String\n}');
		for (const gone of ['Hidden', 'cost', 'secret', 'INTERNAL', 'internal']) {
			expect(printed).not.toContain(gone);
		}
		expect(printed).not.toContain('@');
	});

	test('leaves out an interface that is hidden from the types that implement it', () => {
		const printed = printSchema(
			apiOf(`directive @inaccessible on INTERFACE
interface Node @inaccessible { id: ID! }
type Product implements Node { id: ID! }
type Query { product: Product }`),
		);
		expect(printed).toContain('type Product {');
		expect(printed).not.toContain('Node');
	});

	test('follows the names a @link gives: "as" for a specification, an import renamed', () => {
		const printed = printSchema(
			apiOf(`schema
  @link(url: "https://specs.apollo.dev/link/v1.0")
  @link(url: "https://specs.apollo.dev/inaccessible/v0.2", as: "hidden")
  @link(url: "https://specs.example.dev/audit/v1.0", import: ["@audited", { name: "@owner", as: "@team" }, "Level"])
{ query: Query }
directive @link(url: String, as: String, import: [link__Import]) repeatable on SCHEMA
directive @hidden on FIELD_DEFINITION
directive @audited(level: Level) on FIELD_DEFINITION
directive @team(name: String) on FIELD_DEFINITION
directive @audit__trace on FIELD_DEFINITION
scalar link__Import
enum Level { LOW HIGH }
type Query {
  open: Int @audited(level: HIGH) @team(name: "a") @audit__trace
  closed: Int @hidden
}`),
		);
		expect(printed).toBe('type Query {\n  open: Int\n}');
	});

	test('leaves out a Mutation and a Subscription that are hidden, with their root operation types', async () => {
		const sdl = await supergraphOf(
			'"@key", "@inaccessible"',
			`type Query { a: Int }
type Mutation @inaccessible { m: Int }
type Subscription @inaccessible { s: Int }`,
		);
		expect(sdl).toContain('mutation: Mutation');
		expect(sdl).toContain('subscription: Subscription');
		const api = apiOf(sdl);
		expect(api.getMutationType()).toBeUndefined();
		expect(api.getSubscriptionType()).toBeUndefined();
		expect(printSchema(api)).toBe('type Query {\n  a: Int\n}');
	});

	test('reads a @link on an extension of the schema', () => {
		const printed = printSchema(
			apiOf(`schema { query: Query }
extend schema
  @link(url: "https://specs.apollo.dev/link/v1.0")
  @link(url: "https://specs.example.dev/audit/v1.0", as: "trail", import: ["@audited", "Level"])
directive @link(url: String, as: String, import: [link__Import]) repeatable on SCHEMA
directive @audited(level: Level) on FIELD_DEFINITION
directive @trail__trace on FIELD_DEFINITION
scalar link__Import
scalar trail__Token
enum Level { LOW HIGH }
type Query {
  open: Int @audited(level: HIGH) @trail__trace
}`),
		);
		expect(printed).toBe('type Query {\n  open: Int\n}');
	});

	test('leaves out the extensions of a hidden type, and a type an extension hides', () => {
		const printed = printSchema(
			apiOf(`directive @inaccessible on OBJECT | FIELD_DEFINITION
type Query {
  ok: Boolean
  hidden: Hidden @inaccessible
  late: Late @inaccessible
}
type Hidden @inaccessible { a: Int }
extend type Hidden { b: Int }
type Late { a: Int }
extend type Late @inaccessible { b: Int }`),
		);
		expect(printed).toBe('type Query {\n  ok: Boolean\n}');
	});

	test('returns a schema that has no machinery as it is', () => {
		const sdl = `directive @live on QUERY

type Query {
  me: User
}

type User {
  id: ID!
}`;
		expect(printSchema(apiOf(sdl))).toBe(sdl);
	});
});

describe('an SDL that is not a supergraph', () => {
	test('a syntax error is an error with its line and column, not a throw', () => {
		const [error, ...others] = errorsOf('type Query {\n  ok: \n}');
		expect(others).toEqual([]);
		expect(error).toEqual({
			code: 'INVALID_GRAPHQL',
			message: 'Syntax Error: Expected Name, found "}".',
			fix: expect.stringContaining('Correct the syntax'),
			line: 3,
			column: 1,
		});
	});

	test('a Source names its file', () => {
		const [error] = errorsOf(new Source('type Query {', 'supergraph.graphql'));
		expect(error).toMatchObject({
			code: 'INVALID_GRAPHQL',
			file: 'supergraph.graphql',
			line: 1,
			column: 13,
		});
	});

	test('an empty text is a syntax error', () => {
		expect(errorsOf('')[0]).toMatchObject({
			code: 'INVALID_GRAPHQL',
			message: 'Syntax Error: Unexpected <EOF>.',
		});
	});

	test('a value that is not text says what it takes', () => {
		for (const [value, given] of [
			[undefined, 'undefined'],
			[null, 'null'],
			[{ kind: 'Document', definitions: [] }, 'object'],
		] as const) {
			const [error] = errorsOf(value as unknown as string);
			expect(error?.code).toBe('INVALID_GRAPHQL');
			expect(error?.message).toBe(
				`A supergraph SDL is a string or a graphql Source, not ${given}.`,
			);
			expect(error?.line).toBeUndefined();
		}
	});

	test('SDL that is not a schema gives one error per problem, without a position', () => {
		const errors = errorsOf(
			new Source(
				'type Query { a: Missing @unknown }\ntype Query { b: Int }',
				'supergraph.graphql',
			),
		);
		expect(errors.map(({ message }) => message)).toEqual([
			'Unknown type "Missing".',
			'Unknown directive "@unknown".',
			'There can be only one type named "Query".',
		]);
		for (const error of errors) {
			expect(error.code).toBe('INVALID_API_SCHEMA');
			expect(error.file).toBe('supergraph.graphql');
			expect(error.line).toBeUndefined();
			expect(error.fix).toContain('composeSupergraph');
		}
	});

	test('a field of a hidden type that is not hidden itself is an error', () => {
		const [error] = errorsOf(`directive @inaccessible on OBJECT
type Hidden @inaccessible { a: Int }
type Query { hidden: Hidden }`);
		expect(error).toMatchObject({
			code: 'INVALID_API_SCHEMA',
			message: 'Unknown type "Hidden".',
		});
	});

	test('a type left without a field is an error with its position', () => {
		const [error] = errorsOf(`directive @inaccessible on FIELD_DEFINITION
type Query { ok: Boolean }
type Product {
  cost: Int @inaccessible
}`);
		expect(error).toMatchObject({
			code: 'INVALID_API_SCHEMA',
			message: 'Type Product must define one or more fields.',
			line: 3,
			column: 1,
		});
	});

	test('a document with no query root is an error without a position', () => {
		expect(errorsOf('type Product { id: ID! }')).toEqual([
			{
				code: 'INVALID_API_SCHEMA',
				message: 'Query root type must be provided.',
				fix: expect.stringContaining('composeSupergraph'),
			},
		]);
	});
});
