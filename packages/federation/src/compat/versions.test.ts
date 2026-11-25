// The compatibility cases across the federation versions this package
// defines. The suite's schema links v2.3; the same schema, with only the
// version of its @link changed, has to build and answer for every later
// version, and a schema of v2.0 features for every version.
import { describe, expect, test } from 'bun:test';
import { createGraxia } from '@softistx/graxia';
import { stripIgnoredCharacters } from 'graphql';
import { createSubgraphSchema } from '../create-subgraph-schema';
import { FEDERATION_VERSIONS, type FederationVersion } from '../directives';
import { entitiesQuery, productsClient, serviceSdl } from './client';
import { createProductsSubgraph, productsSdlFor } from './subgraph';
import { UPSTREAM_VERSION } from './upstream';

const minor = (version: FederationVersion) => Number(version.slice(3));

/** The required cases (`_service`, `@link`, a single `@key`) with nothing newer than v2.0. */
const requiredSdl = (version: FederationVersion) => `
	extend schema @link(url: "https://specs.apollo.dev/federation/${version}", import: ["@key", "@external", "@requires", "@provides", "@shareable", "@tag", "@override", "@inaccessible", "@extends"])
	extend type Query { user(email: ID!): User }
	extend type User @key(fields: "email") {
		email: ID! @external
		name: String @override(from: "users")
	}
`;

describe.each(FEDERATION_VERSIONS)('federation %s', (version) => {
	test('the required cases: _service, @link and a single @key', async () => {
		const row = { email: 'support@apollographql.com', name: 'Jane Smith' };
		const request = productsClient(
			createGraxia({
				schema: createSubgraphSchema()({
					typeDefs: requiredSdl(version),
					resolvers: {
						Query: { user: () => row },
						User: {
							__resolveReference: (reference: { email?: unknown }) =>
								reference.email === row.email ? row : null,
						},
					},
				}),
				onUnexpected: false,
			}),
		);
		const sdl = stripIgnoredCharacters(await serviceSdl(request));
		expect(sdl).toContain(
			`@link(url:"https://specs.apollo.dev/federation/${version}"`,
		);
		expect(sdl).toMatch(/type User@key\(fields:"email"\)/);
		const answer = await request({
			query: entitiesQuery('...on User { email name }'),
			variables: { representations: [{ __typename: 'User', ...row }] },
		});
		expect(answer).toEqual({ data: { _entities: [row] } });
	});

	test.skipIf(minor(version) < minor(UPSTREAM_VERSION))(
		"the suite's products schema builds and resolves its entities",
		async () => {
			const request = productsClient(
				createProductsSubgraph(productsSdlFor(version)),
			);
			expect(await serviceSdl(request)).toContain(`/federation/${version}"`);
			const answer = await request({
				query: entitiesQuery(
					'__typename ...on Product { sku } ...on Inventory { deprecatedProducts { sku } }',
				),
				variables: {
					representations: [
						{
							__typename: 'Product',
							sku: 'studio',
							variation: { id: 'platform' },
						},
						{ __typename: 'Inventory', id: 'apollo-oss' },
					],
				},
			});
			expect(answer).toEqual({
				data: {
					_entities: [
						{ __typename: 'Product', sku: 'studio' },
						{
							__typename: 'Inventory',
							deprecatedProducts: [{ sku: 'apollo-federation-v1' }],
						},
					],
				},
			});
		},
	);
});

/** The newest version older than the one the suite links. */
const below = FEDERATION_VERSIONS.filter(
	(version) => minor(version) < minor(UPSTREAM_VERSION),
).at(-1);
if (below === undefined) {
	throw new Error(`no federation version below ${UPSTREAM_VERSION}`);
}

test(`the suite's schema is refused below ${UPSTREAM_VERSION}, where @interfaceObject does not exist`, () => {
	expect(() => createProductsSubgraph(productsSdlFor(below))).toThrow(
		'@interfaceObject',
	);
});
