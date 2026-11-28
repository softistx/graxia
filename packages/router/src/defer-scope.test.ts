import { describe, expect, test } from 'bun:test';
import { buildSchema, GraphQLSchema, parse, print } from 'graphql';
import { scopeDefer } from './defer-scope';

// Not covered: an interface merged by stitching (in `mergedTypes` with
// resolvers), and a router-level check of a union field, since the in-process
// fixture has none.
// `User` is an entity (a subgraph resolves it by key); `Review` and `Node`
// are value types, and `SearchResult` a union over both kinds.
const base = buildSchema(/* GraphQL */ `
	interface Node {
		id: ID!
	}
	type User implements Node {
		id: ID!
		name: String
	}
	type Review implements Node {
		id: ID!
		body: String
		author: User
	}
	union SearchResult = User | Review
	type Query {
		review: Review
		node: Node
		search: [SearchResult!]!
	}
`);
// What stitching records: an entity has a resolver, a value type has none.
const schema = new GraphQLSchema({
	...base.toConfig(),
	extensions: {
		stitchingInfo: {
			mergedTypes: {
				Query: { resolvers: new Map() },
				User: { resolvers: new Map([['users', {}]]) },
				Review: { resolvers: new Map() },
			},
		},
	},
});

/** The query as `scopeDefer` leaves it, printed on one line. */
const scoped = (query: string) =>
	print(scopeDefer(parse(query), schema)).replace(/\s+/g, ' ');

describe('scopeDefer', () => {
	test('keeps a root @defer and an entity @defer', () => {
		expect(scoped('{ ... @defer { review { id } } }')).toContain('@defer');
		expect(
			scoped('{ review { author { id ... @defer { name } } } }'),
		).toContain('@defer');
	});

	test('removes a @defer on a value type', () => {
		expect(scoped('{ review { id ... @defer { body } } }')).not.toContain(
			'@defer',
		);
	});

	describe('a named fragment spread under a value-type parent', () => {
		test('typed on the value type itself loses its @defer', () => {
			const out = scoped(
				'{ review { id ...F @defer } } fragment F on Review { body }',
			);
			expect(out).not.toContain('@defer');
		});

		test('typed on an interface of the value type loses its @defer', () => {
			const out = scoped(
				'{ review { ...F @defer } } fragment F on Node { id }',
			);
			expect(out).not.toContain('@defer');
		});

		test('typed on an entity keeps its @defer: the fragment is fetched by the entity key', () => {
			const out = scoped(
				'{ search { ... on Review { id } ...F @defer } } fragment F on User { name }',
			);
			expect(out).toContain('...F @defer');
		});
	});

	describe('fragments typed on an interface or a union', () => {
		test('an inline fragment on an interface that is not merged loses its @defer', () => {
			expect(scoped('{ node { ... on Node @defer { id } } }')).not.toContain(
				'@defer',
			);
		});

		test('an inline fragment on a union loses its @defer', () => {
			expect(
				scoped('{ search { ... on SearchResult @defer { __typename } } }'),
			).not.toContain('@defer');
		});

		test('an inline fragment on an entity member of a union keeps its @defer', () => {
			expect(scoped('{ search { ... on User @defer { name } } }')).toContain(
				'@defer',
			);
		});

		test('an inline fragment on a value member of a union loses its @defer', () => {
			expect(
				scoped('{ search { ... on Review @defer { body } } }'),
			).not.toContain('@defer');
		});

		test('a named fragment on an interface or a union loses its @defer', () => {
			expect(
				scoped('{ node { ...N @defer } } fragment N on Node { id }'),
			).not.toContain('@defer');
			expect(
				scoped(
					'{ search { ...S @defer } } fragment S on SearchResult { __typename }',
				),
			).not.toContain('@defer');
		});

		test('a @defer without a type condition under a value type loses it', () => {
			expect(scoped('{ review { ... @defer { body } } }')).not.toContain(
				'@defer',
			);
		});
	});
});
