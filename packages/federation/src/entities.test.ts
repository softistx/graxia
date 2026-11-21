import { describe, expect, test } from 'bun:test';
import {
	createGraxia,
	exposedError,
	GraxiaConfigError,
} from '@softistx/graxia';
import { createTestClient } from '@softistx/graxia/testing';
import {
	GraphQLScalarType,
	type GraphQLUnionType,
	graphql,
	graphqlSync,
	Source,
} from 'graphql';
import { createSubgraphSchema } from './create-subgraph-schema';
import type { SubgraphResolvers } from './registry';

const LINK =
	'extend schema @link(url: "https://specs.apollo.dev/federation/v2.9", import: ["@key", "@interfaceObject"])';

const SDL = `${LINK}
type Query { product(id: ID!): Product }
type Product @key(fields: "id") @key(fields: "sku package") @key(fields: "organization { id } code") {
	id: ID!
	sku: String
	package: String
	code: String
	organization: Organization
	name: String
}
type Organization { id: ID! }
type User @key(fields: "id") { id: ID! name: String }
type Review @key(fields: "id", resolvable: false) { id: ID! }
type Media @key(fields: "id") @interfaceObject { id: ID! title: String }
interface Node @key(fields: "id") { id: ID! }
type Book implements Node @key(fields: "id") { id: ID! pages: Int }
`;

type Row = Record<string, unknown>;
type Ctx = { tenant: string };

const PRODUCTS: readonly Row[] = [
	{ id: '1', sku: 'a', package: 'p', code: 'c1', name: 'Table' },
	{ id: '2', sku: 'b', package: 'q', code: 'c2', name: 'Chair' },
	{ id: '3', sku: 'c', package: 'r', code: 'c3', name: 'Lamp' },
];

/** A subgraph whose resolvers record their calls. */
function subgraph(overrides: SubgraphResolvers<Ctx> = {}) {
	const calls: { type: string; references: readonly Row[] }[] = [];
	const one =
		(type: string, find: (reference: Row) => unknown) => (reference: Row) => {
			calls.push({ type, references: [reference] });
			return find(reference);
		};
	const resolvers: SubgraphResolvers<Ctx> = {
		Product: {
			__resolveReferences: (references: readonly Row[]) => {
				calls.push({ type: 'Product', references });
				return references.map(
					(reference) =>
						PRODUCTS.find((row) =>
							reference['id'] !== undefined
								? row['id'] === reference['id']
								: reference['sku'] !== undefined
									? row['sku'] === reference['sku'] &&
										row['package'] === reference['package']
									: row['code'] === reference['code'],
						) ?? null,
				);
			},
		},
		User: {
			__resolveReference: one('User', ({ id }) =>
				id === 'u9' ? null : { id, name: `user ${id}` },
			),
		},
		Media: {
			__resolveReference: one('Media', ({ id }) => ({ id, title: 'Film' })),
		},
		Node: {
			__resolveReference: one('Node', ({ id }) => ({
				__typename: 'Book',
				id,
				pages: 7,
			})),
		},
		Book: {
			__resolveReference: one('Book', ({ id }) => ({ id, pages: 9 })),
		},
		...overrides,
	};
	const schema = createSubgraphSchema<Ctx>()({
		typeDefs: new Source(SDL, 'products.graphql'),
		resolvers,
	});
	const unexpected: unknown[] = [];
	const client = createTestClient(
		createGraxia({
			schema,
			context: () => ({ tenant: 't1' }),
			onUnexpected: (error) => {
				unexpected.push(error);
			},
		}),
	);
	return { schema, client, calls, unexpected };
}

const ENTITIES = `query ($representations: [_Any!]!) {
	_entities(representations: $representations) {
		__typename
		... on Product { id name }
		... on User { id name }
		... on Media { id title }
		... on Book { id pages }
	}
}`;

type Entity = { __typename: string; id: string } & Row;
const entities = async (
	{ client }: ReturnType<typeof subgraph>,
	representations: readonly unknown[],
) =>
	client.query<{ _entities: (Entity | null)[] }>(ENTITIES, {
		variables: { representations },
	});

/** The message of the `GraxiaConfigError` a build throws. */
const refusal = (
	sdl: string,
	resolvers: SubgraphResolvers<unknown> | SubgraphResolvers<unknown>[] = {},
) => {
	try {
		createSubgraphSchema()({
			typeDefs: new Source(`${LINK}\n${sdl}`, 'products.graphql'),
			resolvers,
		});
	} catch (error) {
		expect(error).toBeInstanceOf(GraxiaConfigError);
		return (error as Error).message;
	}
	throw new Error('expected a GraxiaConfigError');
};

const self = { __resolveReference: (reference: Row) => reference };

describe('the entity definitions', () => {
	test('_Entity holds the object types with a resolvable key, and Query gets _entities', () => {
		const { schema } = subgraph();
		const union = schema.getType('_Entity') as GraphQLUnionType;
		expect(union.getTypes().map((type) => type.name)).toEqual([
			'Product',
			'User',
			'Media',
			'Book',
		]);
		const field = schema.getQueryType()?.getFields()['_entities'];
		expect(String(field?.type)).toBe('[_Entity]!');
		expect(String(field?.args[0]?.type)).toBe('[_Any!]!');
		expect(field?.args[0]?.name).toBe('representations');
	});

	test('_service.sdl stays the document as written', async () => {
		const { client } = subgraph();
		const { data } = await client.query<{ _service: { sdl: string } }>(
			'{ _service { sdl } }',
		);
		expect(data?._service.sdl).not.toContain('_Entity');
		expect(data?._service.sdl).not.toContain('_entities');
	});

	test('a subgraph without a resolvable key has neither', () => {
		const schema = createSubgraphSchema()({
			typeDefs: `${LINK} type Query { ok: Boolean } type Review @key(fields: "id", resolvable: false) { id: ID! }`,
		});
		expect(schema.getType('_Entity')).toBeUndefined();
		expect(schema.getQueryType()?.getFields()).not.toHaveProperty('_entities');
	});

	test('a renamed @key and the federation__ prefix are read', () => {
		const renamed = createSubgraphSchema()({
			typeDefs: `extend schema @link(url: "https://specs.apollo.dev/federation/v2.3", import: [{ name: "@key", as: "@primaryKey" }])
				type Query { ok: Boolean } type P @primaryKey(fields: "id") { id: ID! }`,
			resolvers: { P: self },
		});
		expect(renamed.getType('_Entity')).toBeDefined();
		const prefixed = createSubgraphSchema()({
			typeDefs: `extend schema @link(url: "https://specs.apollo.dev/federation/v2.3")
				type Query { ok: Boolean } type P @federation__key(fields: "id") { id: ID! }`,
			resolvers: { P: self },
		});
		expect(prefixed.getType('_Entity')).toBeDefined();
	});

	test('a key on an extension of the type counts', () => {
		const schema = createSubgraphSchema()({
			typeDefs: `${LINK} type Query { ok: Boolean } type P { id: ID! } extend type P @key(fields: "id")`,
			resolvers: { P: self },
		});
		expect(
			(schema.getType('_Entity') as GraphQLUnionType).getTypes(),
		).toHaveLength(1);
	});

	test('_Entity and _entities the document declares itself are kept', () => {
		const schema = createSubgraphSchema()({
			typeDefs: `${LINK}
				union _Entity = P
				type Query { _entities(representations: [_Any!]!): [_Entity]! }
				type P @key(fields: "id") { id: ID! }`,
			resolvers: { P: self },
			incremental: false,
		});
		const result = graphqlSync({
			schema,
			source: '{ _entities(representations: []) { __typename } }',
		});
		expect(result).toEqual({ data: { _entities: [] } });
	});
});

describe('_entities', () => {
	test('one batched call per type, one call per item otherwise, results in input order', async () => {
		const service = subgraph();
		const { data, errors } = await entities(service, [
			{ __typename: 'Product', id: '2' },
			{ __typename: 'User', id: 'u1' },
			{ __typename: 'Product', sku: 'a', package: 'p' },
			{ __typename: 'Media', id: 'm1' },
			{ __typename: 'Product', organization: { id: 'o1' }, code: 'c3' },
			{ __typename: 'User', id: 'u9' },
			{ __typename: 'Product', id: 'missing' },
			{ __typename: 'User', id: 'u2' },
		]);
		expect(errors).toBeUndefined();
		expect(data?._entities).toEqual([
			{ __typename: 'Product', id: '2', name: 'Chair' },
			{ __typename: 'User', id: 'u1', name: 'user u1' },
			{ __typename: 'Product', id: '1', name: 'Table' },
			{ __typename: 'Media', id: 'm1', title: 'Film' },
			{ __typename: 'Product', id: '3', name: 'Lamp' },
			null,
			null,
			{ __typename: 'User', id: 'u2', name: 'user u2' },
		]);
		const of = (type: string) =>
			service.calls.filter((call) => call.type === type);
		expect(of('Product')).toHaveLength(1);
		expect(of('Product')[0]?.references).toEqual([
			{ __typename: 'Product', id: '2' },
			{ __typename: 'Product', sku: 'a', package: 'p' },
			{ __typename: 'Product', organization: { id: 'o1' }, code: 'c3' },
			{ __typename: 'Product', id: 'missing' },
		]);
		expect(of('User').map((call) => call.references[0]?.['id'])).toEqual([
			'u1',
			'u9',
			'u2',
		]);
	});

	test('the resolvers get the context and the info of _entities', async () => {
		const seen: unknown[] = [];
		const service = subgraph({
			User: {
				__resolveReference: (reference, ctx, info) => {
					seen.push(ctx.tenant, info.fieldName);
					return reference;
				},
			},
			Product: {
				__resolveReferences: (references, ctx, info) => {
					seen.push(ctx.tenant, info.fieldName);
					return references;
				},
			},
		});
		await entities(service, [
			{ __typename: 'User', id: 'u1' },
			{ __typename: 'Product', id: '1' },
		]);
		expect(seen).toEqual(['t1', '_entities', 't1', '_entities']);
	});

	test('representations written in the query work like variables', async () => {
		const { client } = subgraph();
		const { data, errors } = await client.query(
			'{ _entities(representations: [{ __typename: "User", id: "u1" }]) { ... on User { name } } }',
		);
		expect(errors).toBeUndefined();
		expect(data).toEqual({ _entities: [{ name: 'user u1' }] });
	});

	test('a frozen row, a class instance and an async resolver are entities too', async () => {
		class UserRow {
			constructor(readonly id: string) {}
			get name() {
				return 'from a class';
			}
		}
		const service = subgraph({
			User: { __resolveReference: async ({ id }) => new UserRow(id) },
			Product: {
				__resolveReferences: async (references) =>
					references.map(({ id }) => Object.freeze({ id, name: 'frozen' })),
			},
		});
		const { data, errors } = await entities(service, [
			{ __typename: 'User', id: 'u1' },
			{ __typename: 'Product', id: '1' },
		]);
		expect(errors).toBeUndefined();
		expect(data?._entities).toEqual([
			{ __typename: 'User', id: 'u1', name: 'from a class' },
			{ __typename: 'Product', id: '1', name: 'frozen' },
		]);
	});

	test('one object returned for two entity types keeps each type', async () => {
		const shared = Object.freeze({ id: 's', name: 'shared', title: 'shared' });
		const service = subgraph({
			User: { __resolveReference: () => shared },
			Media: { __resolveReference: () => shared },
			Product: {
				__resolveReferences: (references) => references.map(() => shared),
			},
		});
		const representations = [
			{ __typename: 'User', id: 's' },
			{ __typename: 'Media', id: 's' },
			{ __typename: 'Product', id: 's' },
			{ __typename: 'User', id: 's' },
		];
		const expected = [
			{ __typename: 'User', id: 's', name: 'shared' },
			{ __typename: 'Media', id: 's', title: 'shared' },
			{ __typename: 'Product', id: 's', name: 'shared' },
			{ __typename: 'User', id: 's', name: 'shared' },
		];
		// twice: the second request finds the object already recorded
		for (const _ of [1, 2]) {
			const { data, errors } = await entities(service, representations);
			expect(errors).toBeUndefined();
			expect(data?._entities).toEqual(expected);
		}
	});

	test('an entity interface resolves to the object type of its value', async () => {
		const service = subgraph();
		const { data, errors } = await entities(service, [
			{ __typename: 'Node', id: 'n1' },
			{ __typename: 'Book', id: 'b1' },
		]);
		expect(errors).toBeUndefined();
		expect(data?._entities).toEqual([
			{ __typename: 'Book', id: 'n1', pages: 7 },
			{ __typename: 'Book', id: 'b1', pages: 9 },
		]);
	});

	test('an entity interface uses its __resolveType, and fails the item when no type comes out', async () => {
		const service = subgraph({
			Node: {
				__resolveType: (value: Row) => (value['pages'] ? 'Book' : undefined),
				__resolveReference: ({ id }) =>
					id === 'n1' ? { id, pages: 3 } : { id },
			},
		});
		const { data, errors } = await entities(service, [
			{ __typename: 'Node', id: 'n1' },
			{ __typename: 'Node', id: 'n2' },
		]);
		expect(data?._entities).toEqual([
			{ __typename: 'Book', id: 'n1', pages: 3 },
			null,
		]);
		expect(errors?.map((error) => error.path)).toEqual([['_entities', 1]]);
		expect(String(service.unexpected[0])).toContain(
			'not an object type implementing Node',
		);
	});
});

describe('null and error per item', () => {
	test('a batch may answer promises; one that rejects fails only its own item', async () => {
		const service = subgraph({
			Product: {
				__resolveReferences: (references) =>
					references.map(({ id }) =>
						id === '2'
							? Promise.reject(exposedError('FORBIDDEN', 'Not yours.'))
							: Promise.resolve(id === '3' ? null : { id, name: 'later' }),
					),
			},
		});
		const { data, errors } = await entities(service, [
			{ __typename: 'Product', id: '1' },
			{ __typename: 'Product', id: '2' },
			{ __typename: 'Product', id: '3' },
		]);
		expect(data?._entities).toEqual([
			{ __typename: 'Product', id: '1', name: 'later' },
			null,
			null,
		]);
		expect(errors?.map((error) => [error.path, error.message])).toEqual([
			[['_entities', 1], 'Not yours.'],
		]);
	});

	test('a throw, a rejection and an Error in a batch each fail their own item', async () => {
		const service = subgraph({
			User: {
				__resolveReference: ({ id }) => {
					if (id === 'u1') {
						throw exposedError('NOT_FOUND', 'No such user.');
					}
					if (id === 'u2') return Promise.reject(new Error('db down'));
					return { id, name: 'ok' };
				},
			},
			Product: {
				__resolveReferences: (references) =>
					references.map(({ id }) =>
						id === '2'
							? exposedError('FORBIDDEN', 'Not yours.')
							: { id, name: 'ok' },
					),
			},
		});
		const { data, errors } = await entities(service, [
			{ __typename: 'User', id: 'u1' },
			{ __typename: 'Product', id: '1' },
			{ __typename: 'User', id: 'u2' },
			{ __typename: 'Product', id: '2' },
			{ __typename: 'User', id: 'u3' },
		]);
		expect(data?._entities).toEqual([
			null,
			{ __typename: 'Product', id: '1', name: 'ok' },
			null,
			null,
			{ __typename: 'User', id: 'u3', name: 'ok' },
		]);
		const byPath = Object.fromEntries(
			(errors ?? []).map((error) => [
				error.path?.join('.'),
				[error.message, error.extensions?.['code']],
			]),
		);
		expect(Object.keys(byPath).sort()).toEqual([
			'_entities.0',
			'_entities.2',
			'_entities.3',
		]);
		expect(byPath['_entities.0']).toEqual(['No such user.', 'NOT_FOUND']);
		expect(byPath['_entities.3']).toEqual(['Not yours.', 'FORBIDDEN']);
		// an unexpected error is masked like any resolver's
		expect(byPath['_entities.2']?.[0]).not.toContain('db down');
		expect(String(service.unexpected[0])).toContain('db down');
	});

	test('a representation of an unknown type, without __typename, or of a referenced-only type', async () => {
		const service = subgraph();
		const { data, errors } = await entities(service, [
			{ __typename: 'Nope', id: '1' },
			{ __typename: 'User', id: 'u1' },
			{ id: '1' },
			{ __typename: 'Review', id: 'r1' },
			{ __typename: 7 },
		]);
		expect(data?._entities).toEqual([
			null,
			{ __typename: 'User', id: 'u1', name: 'user u1' },
			null,
			null,
			null,
		]);
		expect(errors?.map((error) => [error.path?.[1], error.message])).toEqual([
			[
				0,
				'"Nope" is not an entity of this subgraph, so _entities cannot resolve its representation.',
			],
			[
				2,
				'A representation needs a "__typename" naming the entity type to resolve.',
			],
			[
				3,
				'"Review" is not an entity of this subgraph, so _entities cannot resolve its representation.',
			],
			[
				4,
				'A representation needs a "__typename" naming the entity type to resolve.',
			],
		]);
		expect(errors?.[0]?.extensions).toMatchObject({
			code: 'BAD_USER_INPUT',
			fix: expect.stringContaining('_Entity union'),
		});
		expect(service.unexpected).toEqual([]);
	});

	test('a representation that is not an object is refused before execution', async () => {
		const service = subgraph();
		for (const bad of [3, 'Product', ['x'], null]) {
			const { data, errors } = await entities(service, [
				{ __typename: 'User', id: 'u1' },
				bad,
			]);
			expect(data).toBeUndefined();
			expect(errors).toHaveLength(1);
		}
		const { errors } = await entities(service, [3]);
		expect(errors?.[0]?.message).toContain(
			'A representation (_Any) is an object with a "__typename"',
		);
		expect(service.calls).toEqual([]);
	});

	test('a batch that does not answer every reference fails the items of that type only', async () => {
		for (const answer of [[{ id: '1' }], 'nope', undefined]) {
			const service = subgraph({
				Product: { __resolveReferences: () => answer as never },
			});
			const { data, errors } = await entities(service, [
				{ __typename: 'Product', id: '1' },
				{ __typename: 'User', id: 'u1' },
				{ __typename: 'Product', id: '2' },
			]);
			expect(data?._entities).toEqual([
				null,
				{ __typename: 'User', id: 'u1', name: 'user u1' },
				null,
			]);
			expect(errors?.map((error) => error.path?.[1])).toEqual([0, 2]);
			expect(String(service.unexpected[0])).toContain(
				'Product.__resolveReferences must return an array with one result per reference, in the order of the references: 2 expected',
			);
		}
	});

	test('a batch that throws fails each of its items', async () => {
		const service = subgraph({
			Product: {
				__resolveReferences: () => {
					throw exposedError('FORBIDDEN', 'No products for you.');
				},
			},
		});
		const { data, errors } = await entities(service, [
			{ __typename: 'Product', id: '1' },
			{ __typename: 'Product', id: '2' },
		]);
		expect(data?._entities).toEqual([null, null]);
		expect(errors?.map((error) => error.message)).toEqual([
			'No products for you.',
			'No products for you.',
		]);
	});

	test('a result that is not an object fails its item', async () => {
		const service = subgraph({
			User: { __resolveReference: () => 'u1' },
		});
		const { data, errors } = await entities(service, [
			{ __typename: 'User', id: 'u1' },
		]);
		expect(data?._entities).toEqual([null]);
		expect(errors).toHaveLength(1);
		expect(String(service.unexpected[0])).toContain(
			'The reference resolver of User must return an object or null for each representation; it returned a string.',
		);
	});
});

describe('errors when the schema is built', () => {
	const QUERY = 'type Query { ok: Boolean }';

	test('an entity without a reference resolver, at its @key', () => {
		expect(
			refusal(`${QUERY}\ntype Product\n  @key(fields: "id") { id: ID! }`),
		).toBe(
			'products.graphql:4:3: Product is an entity of this subgraph (its @key is resolvable) and has no reference resolver. Add Product.__resolveReference(reference, ctx, info), or the batched Product.__resolveReferences(references, ctx, info), to the resolvers; or write @key(fields: ..., resolvable: false) if this subgraph only references Product.',
		);
		expect(
			refusal(`${QUERY}\ninterface Node @key(fields: "id") { id: ID! }`),
		).toStartWith('products.graphql:3:16: Node is an entity');
	});

	test('a @key naming a field the type does not have', () => {
		expect(
			refusal(`${QUERY}\ntype Product @key(fields: "id upc") { id: ID! }`, {
				Product: self,
			}),
		).toBe(
			'products.graphql:3:27: @key(fields: "id upc") names the field "upc", which Product does not have. Add Product.upc to this subgraph (with @external if another subgraph resolves it), or fix the key.',
		);
		// also for a key this subgraph does not resolve, and inside a nested selection
		expect(
			refusal(
				`${QUERY}\ntype Product @key(fields: "upc", resolvable: false) { id: ID! }`,
			),
		).toContain('names the field "upc", which Product does not have');
		expect(
			refusal(
				`${QUERY}\ntype Product @key(fields: "org { uid }") { org: Org }\ntype Org { id: ID! }`,
				{ Product: self },
			),
		).toContain(
			'@key(fields: "org { uid }") names the field "uid", which Org does not have',
		);
	});

	test('a key may select __typename', () => {
		expect(() =>
			createSubgraphSchema()({
				typeDefs: `${LINK} ${QUERY} type Product @key(fields: "__typename id owner { __typename id }") { id: ID! owner: Owner } type Owner { id: ID! }`,
				resolvers: { Product: self },
			}),
		).not.toThrow();
	});

	test('a field added by an extension is a field of the type', () => {
		expect(() =>
			createSubgraphSchema()({
				typeDefs: `${LINK} ${QUERY} type Product @key(fields: "id") { name: String } extend type Product { id: ID! }`,
				resolvers: { Product: self },
			}),
		).not.toThrow();
	});

	test('a @key whose fields are not a selection', () => {
		expect(
			refusal(`${QUERY}\ntype Product @key(fields: "id {") { id: ID! }`),
		).toStartWith(
			'products.graphql:3:27: @key(fields: "id {") on Product is not a valid selection of fields.',
		);
		expect(
			refusal(`${QUERY}\ntype Product @key(fields: "") { id: ID! }`),
		).toContain('is not a valid selection of fields');
		expect(
			refusal(
				`${QUERY}\ntype Product @key(fields: "... on Product { id }") { id: ID! }`,
			),
		).toContain('is not a list of fields');
		expect(
			refusal(`${QUERY}\ntype Product @key(fields: 3) { id: ID! }`),
		).toStartWith(
			'products.graphql:3:27: @key on Product takes the key\'s fields as a string, such as @key(fields: "id").',
		);
	});

	test('a reference resolver on a type that is not an entity', () => {
		expect(refusal(`${QUERY}\ntype Review { id: ID! }`, { Review: self })).toBe(
			'Resolver Review.__resolveReference is defined but Review is not an entity of this subgraph: it needs a type Review with a resolvable @key in the type definitions.',
		);
		expect(
			refusal(
				`${QUERY}\ntype Review @key(fields: "id", resolvable: false) { id: ID! }`,
				{ Review: { __resolveReferences: (references) => references } },
			),
		).toStartWith('Resolver Review.__resolveReferences is defined but');
	});

	test('both resolvers on one type, one defined twice, or one that is not a function', () => {
		const sdl = `${QUERY}\ntype Product @key(fields: "id") { id: ID! }`;
		expect(
			refusal(sdl, {
				Product: {
					...self,
					__resolveReferences: (references) => references,
				},
			}),
		).toStartWith(
			'Product defines both __resolveReference and __resolveReferences. Keep one:',
		);
		expect(refusal(sdl, [{ Product: self }, { Product: self }])).toBe(
			'Resolver Product.__resolveReference is defined more than once',
		);
		expect(
			refusal(sdl, { Product: { __resolveReference: 'id' as never } }),
		).toBe('Resolver Product.__resolveReference must be a function');
	});

	test('the field resolvers beside a reference resolver are still attached and checked', async () => {
		const sdl = `${QUERY}\ntype Product @key(fields: "id") { id: ID! name: String }`;
		const schema = createSubgraphSchema()({
			typeDefs: `${LINK}\n${sdl}`,
			resolvers: [{ Product: self }, { Product: { name: () => 'named' } }],
			incremental: false,
		});
		const result = await graphql({
			schema,
			source:
				'{ _entities(representations: [{ __typename: "Product", id: 1 }]) { ... on Product { name } } }',
		});
		expect(result.data).toEqual({ _entities: [{ name: 'named' }] });
		expect(refusal(sdl, { Product: { ...self, nope: () => 1 } })).toContain(
			'Product has no field nope',
		);
	});
});

describe('the _Any scalar', () => {
	test('a _Any scalar given in the resolvers replaces the built-in one', async () => {
		const schema = createSubgraphSchema()({
			typeDefs: `${LINK} type Query { ok: Boolean } type P @key(fields: "id") { id: ID! }`,
			resolvers: {
				P: self,
				_Any: new GraphQLScalarType({
					name: '_Any',
					coerceInputValue: (value) => ({ ...(value as object), id: 'x' }),
				}),
			},
		});
		const client = createTestClient(
			createGraxia({ schema, onUnexpected: false }),
		);
		const { data } = await client.query(
			'query ($r: [_Any!]!) { _entities(representations: $r) { ... on P { id } } }',
			{ variables: { r: [{ __typename: 'P', id: '1' }] } },
		);
		expect(data).toEqual({ _entities: [{ id: 'x' }] });
	});
});

describe('an extension of a type the document does not declare', () => {
	test('"extend type Mutation" alone, and an entity declared by extension', async () => {
		const typeDefs = `${LINK}
			extend type Query { ok: Boolean }
			extend type Mutation { rename(id: ID!): Product }
			extend type Product @key(fields: "id") { id: ID! name: String }`;
		const schema = createSubgraphSchema()({
			typeDefs,
			resolvers: {
				Mutation: { rename: (_parent, { id }) => ({ id, name: 'renamed' }) },
				Product: self,
			},
		});
		const client = createTestClient(
			createGraxia({ schema, onUnexpected: false }),
		);
		const renamed = await client.mutate(
			'mutation { rename(id: "1") { name } }',
		);
		expect(renamed.data).toEqual({ rename: { name: 'renamed' } });
		const { data } = await client.query<{ _service: { sdl: string } }>(
			'{ _service { sdl } _entities(representations: [{ __typename: "Product", id: "1" }]) { ... on Product { id } } }',
		);
		expect(data).toMatchObject({ _entities: [{ id: '1' }] });
		// the SDL a composer reads keeps the extensions as written, with no added base
		expect(data?._service.sdl).toContain('extend type Mutation');
		expect(data?._service.sdl).not.toMatch(/^type (Mutation|Product)/m);
	});

	test('interfaces, unions, enums and inputs too', () => {
		const schema = createSubgraphSchema()({
			typeDefs: `${LINK}
				type Query { a: A, color(in: In): Color, u: U }
				type A implements I { id: ID }
				extend interface I { id: ID }
				extend union U = A
				extend enum Color { RED }
				extend input In { a: Int }`,
		});
		expect(String(schema.getType('U')?.astNode?.kind)).toBe(
			'UnionTypeDefinition',
		);
		expect(schema.getType('Color')).toBeDefined();
	});

	test('an extended scalar still needs its declaration', () => {
		expect(
			refusal(
				'type Query { ok: Boolean }\nextend scalar S @specifiedBy(url: "https://example.org")',
			),
		).toContain('Cannot extend type "S" because it is not defined');
	});
});
