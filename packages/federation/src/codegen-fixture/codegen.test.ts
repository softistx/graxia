import { beforeEach, describe, expect, test } from 'bun:test';
import { createGraxia } from '@softistx/graxia';
import { Source } from 'graphql';
import { createSubgraphSchema } from '../create-subgraph-schema';
import type { SubgraphResolvers } from '../types';
import { context, type FixtureContext } from './context';
import type { Resolvers } from './generated';
import { calls, resolvers } from './resolvers';

const file = new URL('./schema.graphql', import.meta.url);
const schema = createSubgraphSchema<
	FixtureContext,
	SubgraphResolvers<FixtureContext, Resolvers>
>()({
	typeDefs: new Source(await Bun.file(file).text(), 'schema.graphql'),
	resolvers,
});
const graxia = createGraxia({ schema, context, onUnexpected: false });

const post = async (body: object) => {
	const response = await graxia.fetch(
		new Request('http://x/graphql', {
			method: 'POST',
			headers: { 'content-type': 'application/json', 'x-user': '7' },
			body: JSON.stringify(body),
		}),
	);
	return response.json();
};

const ENTITIES = `query ($representations: [_Any!]!) {
	_entities(representations: $representations) {
		__typename
		... on Product { name owner { id } }
		... on Review { body author { id } }
		... on User { greeting }
	}
}`;

describe('a subgraph on graphql-codegen resolvers with federation: true', () => {
	beforeEach(() => {
		calls.length = 0;
	});

	test('a query through the generated field resolvers', async () => {
		expect(
			await post({ query: '{ product(id: "2") { sku owner { greeting } } }' }),
		).toEqual({
			data: { product: { sku: 'b', owner: { greeting: 'Hello, 2' } } },
		});
	});

	test('_entities: either key of Product in one batched call, a nested key, @requires', async () => {
		const representations = [
			{ __typename: 'Product', id: '2' },
			{ __typename: 'Review', id: 'r1', author: { id: '9' } },
			{ __typename: 'Product', sku: 'a', package: 'p' },
			{ __typename: 'User', id: '1', name: 'Ada' },
			{ __typename: 'Product', id: 'none' },
		];
		expect(
			await post({ query: ENTITIES, variables: { representations } }),
		).toEqual({
			data: {
				_entities: [
					{ __typename: 'Product', name: 'Chair', owner: { id: '2' } },
					{ __typename: 'Review', body: 'by 9 for 7', author: { id: '9' } },
					{ __typename: 'Product', name: 'Table', owner: { id: '1' } },
					{ __typename: 'User', greeting: 'Hello, Ada' },
					null,
				],
			},
		});
		// one call for the three Products, whatever their key and position
		expect(calls.filter((call) => call.type === 'Product')).toEqual([
			{ type: 'Product', count: 3 },
		]);
		expect(calls.filter((call) => call.type === 'Review')).toHaveLength(1);
	});

	test('the generated file is what codegen.ts produces from schema.graphql', async () => {
		const generated = await Bun.file(
			new URL('./generated.ts', import.meta.url),
		).text();
		// the three things `SubgraphResolvers<Ctx, R>` builds on
		expect(generated).toContain('export type FederationReferenceTypes = {');
		expect(generated).toContain(
			`GraphQLRecursivePick<FederationTypes['Product'], {"sku":true,"package":true}>`,
		);
		expect(generated).toContain(
			`__resolveReference?: ReferenceResolver<Maybe<ResolversTypes['Product']> | FederationReferenceType, FederationReferenceType, ContextType>;`,
		);
		expect(generated).not.toContain('__resolveReferences');
	});
});
