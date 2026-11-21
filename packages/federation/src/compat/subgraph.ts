import { createGraxia } from '@softistx/graxia';
import { Source } from 'graphql';
import { createSubgraphSchema } from '../create-subgraph-schema';
import type { FederationVersion } from '../directives';
import {
	deprecatedProduct,
	inventory,
	products,
	research,
	type UserRow,
	user,
} from './data';

/**
 * The official suite this folder mirrors. Its `products.graphql` is copied
 * here (formatted, otherwise as published) and its cases are the specs beside
 * this file. On a new version of the suite: copy the schema again, port what
 * changed in its `src/tests`, and change this constant.
 */
export const UPSTREAM_SUITE = '@apollo/federation-subgraph-compatibility@3.0.1';

/** The federation version the suite's schema links. */
export const UPSTREAM_VERSION: FederationVersion = 'v2.3';

const file = new URL('./products.graphql', import.meta.url);

/** The suite's `products` schema, as written. */
export const PRODUCTS_SDL = await Bun.file(file).text();

/** The suite's schema linking another federation version. */
export function productsSdlFor(version: FederationVersion): string {
	return PRODUCTS_SDL.replace(
		`/federation/${UPSTREAM_VERSION}"`,
		`/federation/${version}"`,
	);
}

type Reference = Record<string, unknown>;

/** A user reference carries the `@external` fields the router fetched for a `@requires`. */
function userOf(reference: Reference): (UserRow & Reference) | null {
	return reference['email'] === user.email ? { ...user, ...reference } : null;
}

function productOf(reference: Reference) {
	if (typeof reference['id'] === 'string') {
		return products.find((row) => row.id === reference['id']) ?? null;
	}
	const variation = reference['variation'] as { id?: unknown } | undefined;
	return (
		products.find(
			(row) =>
				row.sku === reference['sku'] &&
				(variation
					? row.variation.id === variation.id
					: row.package === reference['package']),
		) ?? null
	);
}

function deprecatedProductOf(reference: Reference) {
	return reference['sku'] === deprecatedProduct.sku &&
		reference['package'] === deprecatedProduct.package
		? deprecatedProduct
		: null;
}

/**
 * The `products` subgraph of the compatibility suite on graxia: the schema
 * built by `createSubgraphSchema` from the suite's SDL (or the SDL given, for
 * another federation version), and the reference rows behind it.
 */
export function createProductsSchema(sdl: string = PRODUCTS_SDL) {
	return createSubgraphSchema()({
		typeDefs: new Source(sdl, 'products.graphql'),
		resolvers: {
			Query: {
				product: (_parent: unknown, { id }: { id: string }) =>
					productOf({ id }),
				deprecatedProduct: (_parent: unknown, args: Reference) =>
					deprecatedProductOf(args),
			},
			Product: {
				__resolveReference: productOf,
				createdBy: () => user,
			},
			DeprecatedProduct: {
				__resolveReference: deprecatedProductOf,
				createdBy: () => user,
			},
			ProductResearch: {
				__resolveReference: (reference: Reference) => {
					const study = reference['study'] as { caseNumber?: unknown };
					return (
						research.find(
							(row) => row.study.caseNumber === study?.caseNumber,
						) ?? null
					);
				},
			},
			User: {
				__resolveReference: userOf,
				averageProductsCreatedPerYear: (row: UserRow) =>
					Math.round(row.totalProductsCreated / row.yearsOfEmployment),
			},
			Inventory: {
				__resolveReference: (reference: Reference) =>
					reference['id'] === inventory.id ? inventory : null,
			},
		},
	});
}

/** The subgraph as a graxia server: `fetch` for the specs, `serve` for the official suite. */
export function createProductsSubgraph(sdl?: string) {
	return createGraxia({
		schema: createProductsSchema(sdl),
		onUnexpected: false,
	});
}
