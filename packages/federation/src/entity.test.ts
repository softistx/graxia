import { describe, expect, test } from 'bun:test';
import { createGraxia } from '@softistx/graxia';
import { createTestClient } from '@softistx/graxia/testing';
import { createSubgraphSchema } from './create-subgraph-schema';
import { entity } from './entity';

type Ctx = { tenant: string };
type ProductRow = { id: string; sku: string; package: string; name: string };

const typeDefs = `extend schema @link(url: "https://specs.apollo.dev/federation/v2.9", import: ["@key"])
type Query { hello: String }
type Product @key(fields: "id") @key(fields: "sku package") {
	id: ID!
	sku: String!
	package: String!
	name: String!
	label: String!
}`;

const ROWS: readonly ProductRow[] = [
	{ id: '1', sku: 'a', package: 'p', name: 'Table' },
	{ id: '2', sku: 'b', package: 'q', name: 'Chair' },
];

const ENTITIES = `query ($representations: [_Any!]!) {
	_entities(representations: $representations) { ... on Product { id label } }
}`;

describe('entity', () => {
	test('returns the resolvers it is given', () => {
		const resolvers = {
			__resolveReference: () => null,
			name: (product: ProductRow) => product.name,
		};
		expect(entity<Ctx>()<ProductRow, 'id'>(resolvers)).toBe(resolvers);
	});

	test('its resolvers answer _entities, by either key, with the row as the parent of the fields', async () => {
		const batches: number[] = [];
		const schema = createSubgraphSchema<Ctx>()({
			typeDefs,
			resolvers: {
				Product: entity<Ctx>()<ProductRow, 'id' | ['sku', 'package']>({
					__resolveReferences: (references) => {
						batches.push(references.length);
						return references.map(
							(reference) =>
								ROWS.find((row) =>
									'id' in reference
										? row.id === reference.id
										: row.sku === reference.sku &&
											row.package === reference.package,
								) ?? null,
						);
					},
					label: (product, _args, ctx) => `${product.name} of ${ctx.tenant}`,
				}),
			},
		});
		const client = createTestClient(
			createGraxia({
				schema,
				context: () => ({ tenant: 't1' }),
				onUnexpected: false,
			}),
		);
		const result = await client.query(ENTITIES, {
			variables: {
				representations: [
					{ __typename: 'Product', sku: 'b', package: 'q' },
					{ __typename: 'Product', id: '1' },
					{ __typename: 'Product', id: 'none' },
				],
			},
		});
		expect(result.errors).toBeUndefined();
		expect(result).toMatchObject({
			data: {
				_entities: [
					{ id: '2', label: 'Chair of t1' },
					{ id: '1', label: 'Table of t1' },
					null,
				],
			},
		});
		expect(batches).toEqual([3]);
	});
});
