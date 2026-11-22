import type { SubgraphResolvers } from '../types';
import type { FixtureContext } from './context';
import type { Resolvers } from './generated';
import type { ProductRow } from './models';

export const rows: readonly ProductRow[] = [
	{ id: '1', sku: 'a', package: 'p', name: 'Table', ownerId: '1' },
	{ id: '2', sku: 'b', package: 'q', name: 'Chair', ownerId: '2' },
];

/** The representations each reference resolver got, for the spec. */
export const calls: { type: string; count: number }[] = [];

/** A complete subgraph map: the generated `Resolvers`, plus the batched reference resolvers. */
export const resolvers: SubgraphResolvers<FixtureContext, Resolvers> = {
	Query: {
		product: (_parent, { id }) => rows.find((row) => row.id === id) ?? null,
	},
	Product: {
		// batched: one call for every Product of the request, either key
		__resolveReferences: (references) => {
			calls.push({ type: 'Product', count: references.length });
			return references.map(
				(reference) =>
					rows.find((row) =>
						'id' in reference
							? row.id === reference.id
							: row.sku === reference.sku && row.package === reference.package,
					) ?? null,
			);
		},
		owner: (product) => ({ id: product.ownerId }),
	},
	Review: {
		// one per representation; the nested key is typed too
		__resolveReference: (reference, ctx) => {
			calls.push({ type: 'Review', count: 1 });
			return {
				id: reference.id,
				body: `by ${reference.author.id} for ${ctx.user.id}`,
				authorId: reference.author.id,
			};
		},
		author: (review) => ({ id: review.authorId }),
	},
	User: {
		// owned elsewhere: the reference is the parent of the fields added here;
		// `name` is @external, there when the router sends it for @requires
		__resolveReference: (reference) => reference,
		greeting: (user) => `Hello, ${user.name ?? user.id}`,
	},
};
