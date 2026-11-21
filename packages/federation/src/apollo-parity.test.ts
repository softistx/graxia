import { describe, expect, test } from 'bun:test';
// Reference only: Apollo's subgraph library is a devDependency used by this
// spec to compare behaviour. Nothing under src imports it at run time.
import { buildSubgraphSchema } from '@apollo/subgraph';
import {
	type GraphQLSchema,
	type GraphQLUnionType,
	graphql,
	parse,
} from 'graphql';
import { createSubgraphSchema } from './create-subgraph-schema';

const LINK =
	'extend schema @link(url: "https://specs.apollo.dev/federation/v2.9", import: ["@key", "@interfaceObject"])';

const SDL = `${LINK}
type Query { ok: Boolean }
extend type Mutation { touch: Boolean }
type Product @key(fields: "id") @key(fields: "sku organization { id }") {
	id: ID!
	sku: String
	organization: Organization
	name: String
}
type Organization { id: ID! }
type Media @key(fields: "id") @interfaceObject { id: ID! title: String }
interface Node @key(fields: "id") { id: ID! }
type Book implements Node @key(fields: "id") { id: ID! pages: Int }
`;

type Row = Record<string, unknown>;

/** The same resolvers for both libraries; the batched variant is graxia's own. */
const resolvers = () => ({
	Product: {
		__resolveReference: (reference: Row) =>
			reference['id'] === 'missing'
				? null
				: {
						id: 'p',
						...reference,
						name: `product ${reference['id'] ?? reference['sku']}`,
					},
	},
	Media: {
		__resolveReference: ({ id }: Row) => ({ id, title: 'Film' }),
	},
	Node: {
		__resolveReference: ({ id }: Row) => ({ __typename: 'Book', id, pages: 7 }),
	},
	Book: {
		__resolveReference: ({ id }: Row) => ({ id, pages: 9 }),
	},
});

const apollo = (): GraphQLSchema =>
	buildSubgraphSchema({
		typeDefs: parse(SDL),
		resolvers: resolvers() as never,
	});
const graxia = (): GraphQLSchema =>
	createSubgraphSchema()({
		typeDefs: SDL,
		resolvers: resolvers(),
		incremental: false,
	});

const QUERY = `query ($representations: [_Any!]!) {
	_entities(representations: $representations) {
		__typename
		... on Product { id sku name }
		... on Media { id title }
		... on Book { id pages }
	}
}`;

const run = (schema: GraphQLSchema, representations: readonly unknown[]) =>
	graphql({ schema, source: QUERY, variableValues: { representations } });

describe("the same subgraph on Apollo's @apollo/subgraph and on graxia", () => {
	test('_Entity has the same members and _entities the same signature', () => {
		const members = (schema: GraphQLSchema) =>
			(schema.getType('_Entity') as GraphQLUnionType)
				.getTypes()
				.map((type) => type.name)
				.sort();
		const signature = (schema: GraphQLSchema) => {
			const field = schema.getQueryType()?.getFields()['_entities'];
			return `${field?.args.map((arg) => `${arg.name}: ${arg.type}`)} => ${field?.type}`;
		};
		expect(members(graxia())).toEqual(members(apollo()));
		expect(signature(graxia())).toBe(signature(apollo()));
		expect(signature(graxia())).toBe('representations: [_Any!]! => [_Entity]!');
	});

	test('_entities answers the same data, in the same order', async () => {
		const representations = [
			{ __typename: 'Media', id: 'm1' },
			{ __typename: 'Product', id: '1' },
			{ __typename: 'Product', sku: 's', organization: { id: 'o1' } },
			{ __typename: 'Product', id: 'missing' },
			{ __typename: 'Node', id: 'n1' },
			{ __typename: 'Book', id: 'b1' },
			{ __typename: 'Product', id: '2' },
		];
		const expected = await run(apollo(), representations);
		expect(expected.errors).toBeUndefined();
		expect(expected.data?.['_entities']).toHaveLength(7);
		const actual = await run(graxia(), representations);
		expect(JSON.parse(JSON.stringify(actual))).toEqual(
			JSON.parse(JSON.stringify(expected)),
		);
	});

	test('a rejection for one representation is on the same path', async () => {
		const failing = () => ({
			...resolvers(),
			Product: {
				__resolveReference: async ({ id }: Row) => {
					if (id === '2') throw new Error('boom');
					return { id };
				},
			},
		});
		const representations = [
			{ __typename: 'Product', id: '1' },
			{ __typename: 'Product', id: '2' },
		];
		const expected = await run(
			buildSubgraphSchema({
				typeDefs: parse(SDL),
				resolvers: failing() as never,
			}),
			representations,
		);
		const actual = await run(
			createSubgraphSchema()({
				typeDefs: SDL,
				resolvers: failing(),
				incremental: false,
			}),
			representations,
		);
		expect(actual.data).toEqual(expected.data);
		expect(
			actual.errors?.map(({ message, path }) => ({ message, path })),
		).toEqual(expected.errors?.map(({ message, path }) => ({ message, path })));
		expect(actual.errors?.[0]?.path).toEqual(['_entities', 1]);
	});
});

describe('where graxia departs from @apollo/subgraph, on purpose', () => {
	test('an unknown __typename fails its item, not the whole _entities field', async () => {
		const representations = [
			{ __typename: 'Product', id: '1' },
			{ __typename: 'Nope' },
		];
		const theirs = await run(apollo(), representations);
		expect(theirs.data).toBeNull();
		const ours = await run(graxia(), representations);
		expect(ours.data?.['_entities']).toMatchObject([{ id: '1' }, null]);
		expect(ours.errors?.[0]?.path).toEqual(['_entities', 1]);
	});

	test('a type whose keys are all resolvable: false stays out of _Entity', () => {
		const sdl = `${LINK} type Query { ok: Boolean }
			type Review @key(fields: "id", resolvable: false) { id: ID! }
			type User @key(fields: "id") { id: ID! }`;
		const members = (schema: GraphQLSchema) =>
			(schema.getType('_Entity') as GraphQLUnionType)
				.getTypes()
				.map((type) => type.name);
		expect(members(buildSubgraphSchema({ typeDefs: parse(sdl) }))).toEqual([
			'Review',
			'User',
		]);
		expect(
			members(
				createSubgraphSchema()({
					typeDefs: sdl,
					resolvers: { User: { __resolveReference: (reference) => reference } },
				}),
			),
		).toEqual(['User']);
	});

	test('an entity needs a reference resolver, where Apollo answers the representation', async () => {
		const sdl = `${LINK} type Query { ok: Boolean } type User @key(fields: "id") { id: ID! }`;
		const theirs = await graphql({
			schema: buildSubgraphSchema({ typeDefs: parse(sdl) }),
			source:
				'{ _entities(representations: [{ __typename: "User", id: "u1" }]) { ... on User { id } } }',
		});
		expect(theirs.data).toEqual({ _entities: [{ id: 'u1' }] });
		expect(() => createSubgraphSchema()({ typeDefs: sdl })).toThrow(
			'User is an entity of this subgraph',
		);
	});
});
