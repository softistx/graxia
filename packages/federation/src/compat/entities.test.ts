// The query cases of Apollo's subgraph compatibility suite (UPSTREAM_SUITE in
// ./upstream), ported to bun:test. A case the suite sends to the subgraph is
// sent as it is. A case the suite sends through Apollo Router cannot be: its
// root field belongs to another subgraph (`inventory`), or its answer needs
// the fields of one (`@requires`). Each is sent here as the fetch a router
// plans for this subgraph: the root query when products owns the root field
// (`@shareable`, `@override`), otherwise the `_entities` query with the
// representations the other subgraphs would have filled.
import { describe, expect, test } from 'bun:test';
import { entitiesQuery, productsClient } from './client';

const request = productsClient();

const entities = (selection: string, representations: readonly object[]) =>
	request({
		query: entitiesQuery(selection),
		variables: { representations },
	});

describe('@key, resolved by _entities', () => {
	test('@key single (required): User by email', async () => {
		const answer = await entities('...on User { email name }', [
			{ __typename: 'User', email: 'support@apollographql.com' },
		]);
		expect(answer).not.toHaveProperty('errors');
		expect(answer.data).toEqual({
			_entities: [{ email: 'support@apollographql.com', name: 'Jane Smith' }],
		});
	});

	test('@key multiple: DeprecatedProduct by sku and package', async () => {
		const answer = await entities(
			'...on DeprecatedProduct { sku package reason }',
			[
				{
					__typename: 'DeprecatedProduct',
					sku: 'apollo-federation-v1',
					package: '@apollo/federation-v1',
				},
			],
		);
		expect(answer).not.toHaveProperty('errors');
		expect(answer.data).toEqual({
			_entities: [
				{
					sku: 'apollo-federation-v1',
					package: '@apollo/federation-v1',
					reason: 'Migrate to Federation V2',
				},
			],
		});
	});

	test('@key composite: ProductResearch by study { caseNumber }', async () => {
		const answer = await entities(
			'...on ProductResearch { study { caseNumber description } }',
			[{ __typename: 'ProductResearch', study: { caseNumber: '1234' } }],
		);
		expect(answer).not.toHaveProperty('errors');
		expect(answer.data).toEqual({
			_entities: [
				{ study: { caseNumber: '1234', description: 'Federation Study' } },
			],
		});
	});

	test('repeatable @key: Product by each of its three keys, in the order asked', async () => {
		const answer = await entities('...on Product { id sku }', [
			{ __typename: 'Product', id: 'apollo-federation' },
			{
				__typename: 'Product',
				sku: 'federation',
				package: '@apollo/federation',
			},
			{ __typename: 'Product', sku: 'studio', variation: { id: 'platform' } },
		]);
		expect(answer).not.toHaveProperty('errors');
		expect(answer.data).toEqual({
			_entities: [
				{ id: 'apollo-federation', sku: 'federation' },
				{ id: 'apollo-federation', sku: 'federation' },
				{ id: 'apollo-studio', sku: 'studio' },
			],
		});
	});
});

describe('fields the subgraph answers itself', () => {
	test('@provides: the locally computed field, not the owner subgraph value', async () => {
		const answer = await request<{
			product: { createdBy: { email: string; totalProductsCreated: number } };
		}>({
			query: `query ($id: ID!) {
				product(id: $id) { createdBy { email totalProductsCreated } }
			}`,
			variables: { id: 'apollo-federation' },
		});
		expect(answer).not.toHaveProperty('errors');
		const createdBy = answer.data?.product.createdBy;
		expect(createdBy).toEqual({
			email: 'support@apollographql.com',
			totalProductsCreated: expect.any(Number),
		});
		// 4 is what the users subgraph of the suite answers
		expect(createdBy?.totalProductsCreated).not.toBe(4);
	});

	test('@inaccessible: the field is still served by the subgraph', async () => {
		const answer = await request({
			query: `query GetProduct($id: ID!) {
				product(id: $id) { dimensions { unit } }
			}`,
			variables: { id: 'apollo-federation' },
		});
		expect(answer).not.toHaveProperty('errors');
		expect(answer.data).toEqual({ product: { dimensions: { unit: 'kg' } } });
	});

	test('@shareable: the fields of a shared type', async () => {
		const answer = await request({
			query: `query GetProduct($id: ID!) {
				product(id: $id) { dimensions { size weight } }
			}`,
			variables: { id: 'apollo-federation' },
		});
		expect(answer).not.toHaveProperty('errors');
		expect(answer.data).toEqual({
			product: { dimensions: { size: 'small', weight: 1 } },
		});
	});
});

describe('the subgraph fetch a router plans', () => {
	test('@requires: the field computed from the @external fields of the representation', async () => {
		const answer = await entities(
			'...on User { averageProductsCreatedPerYear }',
			[
				{
					__typename: 'User',
					email: 'support@apollographql.com',
					totalProductsCreated: 4,
					yearsOfEmployment: 10,
				},
				{
					__typename: 'User',
					email: 'support@apollographql.com',
					totalProductsCreated: 30,
					yearsOfEmployment: 3,
				},
			],
		);
		expect(answer).not.toHaveProperty('errors');
		// Math.round(4 / 10) and 30 / 3: the representation's values, not the rows'
		expect(answer.data).toEqual({
			_entities: [
				{ averageProductsCreatedPerYear: 0 },
				{ averageProductsCreatedPerYear: 10 },
			],
		});
	});

	test("@override: the overridden user name, by the suite's own query", async () => {
		const answer = await request({
			query: `query GetProduct($id: ID!) {
				product(id: $id) { createdBy { name } }
			}`,
			variables: { id: 'apollo-federation' },
		});
		expect(answer).not.toHaveProperty('errors');
		expect(answer.data).toEqual({
			product: { createdBy: { name: 'Jane Smith' } },
		});
	});

	test('@override: User.name by _entities, as a router asks it for a user of another subgraph', async () => {
		const answer = await entities('...on User { name }', [
			{ __typename: 'User', email: 'support@apollographql.com' },
		]);
		expect(answer).not.toHaveProperty('errors');
		expect(answer.data).toEqual({ _entities: [{ name: 'Jane Smith' }] });
	});

	test('@interfaceObject: the fields added to the Inventory interface of another subgraph', async () => {
		const answer = await entities(
			'...on Inventory { deprecatedProducts { sku reason } }',
			[{ __typename: 'Inventory', id: 'apollo-oss' }],
		);
		expect(answer).not.toHaveProperty('errors');
		expect(answer.data).toEqual({
			_entities: [
				{
					deprecatedProducts: [
						{
							sku: 'apollo-federation-v1',
							reason: 'Migrate to Federation V2',
						},
					],
				},
			],
		});
	});

	test('a mixed batch: every entity type in one _entities call, null for a key with no row', async () => {
		const answer = await entities(
			`__typename
			...on Product { id }
			...on User { name }
			...on Inventory { id }
			...on ProductResearch { study { description } }`,
			[
				{ __typename: 'Inventory', id: 'apollo-oss' },
				{ __typename: 'Product', id: 'apollo-studio' },
				{ __typename: 'Product', id: 'nope' },
				{ __typename: 'User', email: 'support@apollographql.com' },
				{ __typename: 'ProductResearch', study: { caseNumber: '1235' } },
			],
		);
		expect(answer).not.toHaveProperty('errors');
		expect(answer.data).toEqual({
			_entities: [
				{ __typename: 'Inventory', id: 'apollo-oss' },
				{ __typename: 'Product', id: 'apollo-studio' },
				null,
				{ __typename: 'User', name: 'Jane Smith' },
				{
					__typename: 'ProductResearch',
					study: { description: 'Studio Study' },
				},
			],
		});
	});
});

describe('ftv1 (federated tracing)', () => {
	test('not supported: the trace header is ignored and no extensions.ftv1 is sent', async () => {
		const answer = await request(
			{ query: 'query { __typename }' },
			{ 'apollo-federation-include-trace': 'ftv1' },
		);
		expect(answer).toEqual({ data: { __typename: 'Query' } });
	});

	// The suite's own assertion, kept failing on purpose: when it passes, ftv1
	// landed and the compatibility table of the README has to say so.
	test.failing('the suite expects a trace in extensions.ftv1', async () => {
		const answer = await request(
			{ query: 'query { __typename }' },
			{ 'apollo-federation-include-trace': 'ftv1' },
		);
		expect(answer.extensions?.['ftv1']).toEqual(expect.any(String));
	});
});
