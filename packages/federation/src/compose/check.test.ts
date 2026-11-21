import { describe, expect, test } from 'bun:test';
import {
	findBreakingChanges,
	findDangerousChanges,
	type GraphQLSchema,
	Source,
} from 'graphql';
import { apiSchemaFromSupergraph } from './api-schema';
import { checkSupergraph, severityOf } from './check';
import { changeFixFor } from './check-fixes';
import type { SupergraphCheckSuccess } from './check-types';
import { composeSupergraph } from './compose';
import { subgraph } from './fixtures.test-util';
import type { SupergraphSubgraph } from './types';

const IMPORTS = '"@key", "@inaccessible", "@shareable"';

const products = (body: string): SupergraphSubgraph =>
	subgraph('products', IMPORTS, body);

const PRODUCTS = `type Query {
  product(id: ID): Product
}
type Product @key(fields: "id") {
  id: ID!
  name: String
  price: Int
}`;

const supergraph = async (
	...subgraphs: readonly SupergraphSubgraph[]
): Promise<string> => {
	const result = await composeSupergraph(subgraphs);
	if (!result.ok) throw new Error(result.errors[0]?.message);
	return result.supergraphSdl;
};

/** Composes the previous and the next subgraphs, and compares the two supergraphs. */
const check = async (
	previous: readonly SupergraphSubgraph[],
	next: readonly SupergraphSubgraph[],
): Promise<SupergraphCheckSuccess> => {
	const result = checkSupergraph(
		await supergraph(...previous),
		await supergraph(...next),
	);
	if (!result.ok) throw new Error(result.errors[0]?.message);
	return result;
};

const summary = ({ changes }: SupergraphCheckSuccess) =>
	changes.map(({ severity, type, message }) => [severity, type, message]);

describe('a breaking change', () => {
	test('a removed field', async () => {
		const result = await check(
			[products(PRODUCTS)],
			[products(PRODUCTS.replace('  price: Int\n', ''))],
		);
		expect(result.ok).toBe(true);
		expect(result.errors).toBeUndefined();
		expect(result.changes).toEqual([
			{
				severity: 'breaking',
				type: 'FIELD_REMOVED',
				message: 'Field Product.price was removed.',
				fix: expect.stringContaining('@deprecated'),
			},
		]);
		expect(result.breaking).toEqual(result.changes);
		expect(result.dangerous).toEqual([]);
		expect(result.safe).toEqual([]);
	});

	test('a tightened argument', async () => {
		const result = await check(
			[products(PRODUCTS)],
			[products(PRODUCTS.replace('id: ID)', 'id: ID!)'))],
		);
		expect(summary(result)).toEqual([
			[
				'breaking',
				'ARG_CHANGED_KIND',
				'Argument Query.product(id:) has changed type from ID to ID!.',
			],
		]);
		expect(result.breaking[0]?.fix).toContain('stricter type');
	});

	test('a field newly marked @inaccessible counts as removed', async () => {
		const result = await check(
			[products(PRODUCTS)],
			[products(PRODUCTS.replace('price: Int', 'price: Int @inaccessible'))],
		);
		expect(summary(result)).toEqual([
			['breaking', 'FIELD_REMOVED', 'Field Product.price was removed.'],
		]);
		expect(result.breaking[0]?.fix).toContain('@inaccessible');
	});

	test('a type newly marked @inaccessible counts as removed, with the fields that returned it', async () => {
		const body = `${PRODUCTS}
extend type Query {
  stock: Stock
}
type Stock {
  count: Int
}`;
		const result = await check(
			[products(body)],
			[
				products(
					body
						.replace('stock: Stock', 'stock: Stock @inaccessible')
						.replace('type Stock', 'type Stock @inaccessible'),
				),
			],
		);
		expect(summary(result).map(([, type]) => type)).toEqual([
			'TYPE_REMOVED',
			'FIELD_REMOVED',
		]);
		expect(result.breaking).toHaveLength(2);
	});
});

describe('a change that does not break', () => {
	test('an added field is safe, an added optional argument and an added enum value are dangerous', async () => {
		const body = `${PRODUCTS}\nenum Kind { BOOK }\nextend type Product { kind: Kind }`;
		const result = await check(
			[products(body)],
			[
				products(
					body
						.replace('id: ID)', 'id: ID, locale: String)')
						.replace('BOOK', 'BOOK GAME')
						.replace('kind: Kind', 'kind: Kind\n  weight: Int'),
				),
			],
		);
		expect(result.breaking).toEqual([]);
		expect(result.dangerous.map(({ type }) => type).sort()).toEqual([
			'OPTIONAL_ARG_ADDED',
			'VALUE_ADDED_TO_ENUM',
		]);
		expect(result.safe.map(({ type, message }) => [type, message])).toEqual([
			['FIELD_ADDED', 'Field Product.weight was added.'],
		]);
		expect(result.safe[0]?.fix).toStartWith('Nothing to change');
		expect(result.changes).toHaveLength(3);
		for (const { fix } of result.changes) expect(fix).not.toBe('');
	});

	test('a field moved to another subgraph, and a subgraph url that changes, are no change', async () => {
		const reviews = (body: string) => subgraph('reviews', IMPORTS, body);
		const entity = (fields: string) =>
			`type Product @key(fields: "id") {\n  id: ID!\n${fields}}`;
		const result = await check(
			[products(PRODUCTS), reviews(entity('  reviews: [String!]!\n'))],
			[
				{
					...products(PRODUCTS.replace('  price: Int\n', '')),
					url: 'http://products-v2.internal/graphql',
				},
				reviews(entity('  reviews: [String!]!\n  price: Int\n')),
			],
		);
		expect(result.changes).toEqual([]);
	});

	test('a standard scalar that leaves or enters the schema is not a change of its own', async () => {
		// price is the only Int: graphql also reports "Standard scalar Int was removed…"
		const removed = await check(
			[products(PRODUCTS)],
			[products(PRODUCTS.replace('  price: Int\n', ''))],
		);
		expect(removed.changes.map(({ type }) => type)).toEqual(['FIELD_REMOVED']);
		const added = await check(
			[products(PRODUCTS.replace('  price: Int\n', ''))],
			[products(PRODUCTS)],
		);
		expect(summary(added)).toEqual([
			['safe', 'FIELD_ADDED', 'Field Product.price was added.'],
		]);
	});

	test('a scalar of the schema that is removed is a change', async () => {
		const body = `${PRODUCTS}\nscalar Date\nextend type Product { made: Date }`;
		const result = await check([products(body)], [products(PRODUCTS)]);
		expect(summary(result)).toEqual([
			['breaking', 'TYPE_REMOVED', 'Date was removed.'],
			['breaking', 'FIELD_REMOVED', 'Field Product.made was removed.'],
		]);
	});

	test('the same supergraph twice has no change', async () => {
		const sdl = await supergraph(products(PRODUCTS));
		expect(checkSupergraph(sdl, sdl)).toEqual({
			ok: true,
			changes: [],
			breaking: [],
			dangerous: [],
			safe: [],
		});
	});

	test('an API schema without the machinery compares with a supergraph', async () => {
		const result = checkSupergraph(
			'type Query { product(id: ID): Product }\ntype Product { id: ID! name: String }',
			await supergraph(products(PRODUCTS)),
		);
		if (!result.ok) throw new Error('expected a comparison');
		expect(summary(result)).toEqual([
			['safe', 'FIELD_ADDED', 'Field Product.price was added.'],
		]);
	});
});

describe('an SDL that cannot be read', () => {
	test('is an error naming the supergraph, its file and its position, not a throw', async () => {
		const previous = await supergraph(products(PRODUCTS));
		const result = checkSupergraph(
			previous,
			new Source('type Query {\n  product: \n}', 'next.graphql'),
		);
		expect(result).toEqual({
			ok: false,
			errors: [
				{
					supergraph: 'next',
					code: 'INVALID_GRAPHQL',
					message: 'Syntax Error: Expected Name, found "}".',
					fix: expect.stringContaining('Correct the syntax'),
					file: 'next.graphql',
					line: 3,
					column: 1,
				},
			],
		});
		expect(result.changes).toBeUndefined();
		expect(result.breaking).toBeUndefined();
	});

	test('lists the errors of both, the previous one first', () => {
		const result = checkSupergraph('type Query {', 'type Product { id: ID! }');
		if (result.ok) throw new Error('expected errors');
		expect(
			result.errors.map(({ supergraph, code }) => [supergraph, code]),
		).toEqual([
			['previous', 'INVALID_GRAPHQL'],
			['next', 'INVALID_API_SCHEMA'],
		]);
	});

	test('a previous supergraph that was never written is an error', () => {
		const result = checkSupergraph(
			undefined as unknown as string,
			'type Query { ok: Boolean }',
		);
		if (result.ok) throw new Error('expected errors');
		expect(result.errors).toHaveLength(1);
		expect(result.errors[0]).toMatchObject({
			supergraph: 'previous',
			message:
				'A supergraph SDL is a string or a graphql Source, not undefined.',
		});
	});
});

describe("graphql's own classes", () => {
	const api = (sdl: string): GraphQLSchema => {
		const result = apiSchemaFromSupergraph(sdl);
		if (!result.ok) throw new Error(result.errors[0]?.message);
		return result.schema;
	};
	const BEFORE = `type Query {
  product(id: ID, filter: Filter): Product
  old: Int
}
type Product { id: ID! kind: Kind count: Int }
enum Kind { BOOK }
input Filter { text: String }`;

	test.each([
		[
			'an optional argument and an optional input field added',
			BEFORE.replace('id: ID,', 'id: ID, locale: String,').replace(
				'text: String',
				'text: String, limit: Int',
			),
			['OPTIONAL_ARG_ADDED', 'OPTIONAL_INPUT_FIELD_ADDED'],
		],
		[
			'a field removed, a required argument added, an enum value added',
			BEFORE.replace('  old: Int\n', '')
				.replace('id: ID,', 'id: ID, tenant: ID!,')
				.replace('BOOK', 'BOOK GAME'),
			['FIELD_REMOVED', 'REQUIRED_ARG_ADDED', 'VALUE_ADDED_TO_ENUM'],
		],
	])(
		'%s: breaking and dangerous are those of graphql',
		(_name, after, types) => {
			const result = checkSupergraph(BEFORE, after);
			if (!result.ok) throw new Error('expected a comparison');
			const own = (changes: typeof result.changes) =>
				changes.map(({ type, message }) => ({ type, description: message }));
			const [previous, next] = [api(BEFORE), api(after)];
			expect(own(result.breaking)).toEqual(findBreakingChanges(previous, next));
			expect(own(result.dangerous)).toEqual(
				findDangerousChanges(previous, next),
			);
			expect(
				[...result.breaking, ...result.dangerous]
					.map(({ type }): string => type)
					.sort(),
			).toEqual(types);
		},
	);

	test('a change type graphql adds later is safe, with a general fix', () => {
		expect(severityOf('FIELD_REMOVED')).toBe('breaking');
		expect(severityOf('OPTIONAL_ARG_ADDED')).toBe('dangerous');
		expect(severityOf('SOMETHING_NEW')).toBe('safe');
		expect(severityOf('toString')).toBe('safe');
		expect(changeFixFor('SOMETHING_NEW')).toStartWith('Check the operations');
		expect(changeFixFor('toString')).toBe(changeFixFor('SOMETHING_NEW'));
		expect(changeFixFor('FIELD_ADDED')).toStartWith('Nothing to change');
	});
});
