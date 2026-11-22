import { createSubgraphSchema } from '../create-subgraph-schema';
import type { SubgraphResolvers } from '../types';
import type { FixtureContext } from './context';
import type { FederationReferenceTypes, Resolvers } from './generated';
import type { ProductRow, UserRef } from './models';
import { resolvers } from './resolvers';

type Equal<A, B> =
	(<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
		? true
		: false;
const assertType = <_T extends true>() => {};

const typeDefs = 'type Query { me: String }';
type Typed<Ctx = FixtureContext> = SubgraphResolvers<
	FixtureContext,
	Resolvers<Ctx>
>;

// a complete map, with batched and per-item reference resolvers, is accepted
createSubgraphSchema<FixtureContext, Typed>()({ typeDefs, resolvers });
// the generated map alone is the usual second generic: createSubgraphSchema wraps it
createSubgraphSchema<FixtureContext, Resolvers>()({ typeDefs, resolvers });
createSubgraphSchema<FixtureContext, Resolvers>()({
	typeDefs,
	resolvers: [
		{
			Product: {
				__resolveReferences: (references, ctx) => {
					assertType<
						Equal<
							typeof references,
							readonly FederationReferenceTypes['Product'][]
						>
					>();
					assertType<Equal<typeof ctx, FixtureContext>>();
					return references.map(() => null);
				},
			},
		},
		{
			Review: {
				__resolveReference: (reference) => {
					assertType<
						Equal<typeof reference, FederationReferenceTypes['Review']>
					>();
					return null;
				},
			},
		},
	],
});
createSubgraphSchema<FixtureContext, Resolvers>()({
	typeDefs,
	resolvers: {
		Warehouse: {
			// @ts-expect-error Warehouse is not an entity here, wrapped or not
			__resolveReferences: () => [],
		},
	},
});

// __resolveReference: the reference is typed from the @key (codegen's own type)
createSubgraphSchema<FixtureContext, Typed>()({
	typeDefs,
	resolvers: {
		Review: {
			__resolveReference: (reference, ctx) => {
				assertType<
					Equal<typeof reference, FederationReferenceTypes['Review']>
				>();
				assertType<Equal<typeof ctx, FixtureContext>>();
				// the nested key
				assertType<Equal<typeof reference.author.id, string>>();
				// @ts-expect-error body is not in the key
				void reference.body;
				return null;
			},
		},
	},
});

// __resolveReferences: the same reference, in a readonly array, and the schema's context
createSubgraphSchema<FixtureContext, Typed>()({
	typeDefs,
	resolvers: {
		Product: {
			__resolveReferences: (references, ctx, info) => {
				assertType<
					Equal<
						typeof references,
						readonly FederationReferenceTypes['Product'][]
					>
				>();
				assertType<Equal<typeof ctx, FixtureContext>>();
				void info.fieldName;
				return references.map((reference) => {
					assertType<Equal<typeof reference.__typename, 'Product'>>();
					// @ts-expect-error two keys: id is in one of them only, narrow first
					void reference.id;
					// @ts-expect-error name is in no key
					void reference.name;
					if ('id' in reference) {
						assertType<Equal<typeof reference.id, string>>();
						// @ts-expect-error a mistyped key
						void reference.idd;
						return null;
					}
					assertType<Equal<typeof reference.sku, string>>();
					assertType<Equal<typeof reference.package, string>>();
					return null;
				});
			},
		},
	},
});

// what a batch may hold: the mapper's row, null, an Error, a promise of one of these
const row: ProductRow = {
	id: '1',
	sku: 'a',
	package: 'p',
	name: 'n',
	ownerId: '1',
};
const batched: Typed = {
	Product: {
		__resolveReferences: async () => [
			row,
			null,
			new Error('gone'),
			Promise.resolve(row),
			Promise.resolve(new Error('gone')),
		],
	},
	// as __resolveReference does, a batch may answer with the references themselves
	User: { __resolveReferences: (references) => references },
};
void batched;
const wrongRow: Typed = {
	Product: {
		// @ts-expect-error a Product is a ProductRow, not a user
		__resolveReferences: () => [{ id: '1' } satisfies UserRef],
	},
};
void wrongRow;
const notAnArray: Typed = {
	Product: {
		// @ts-expect-error one result per reference, in an array
		__resolveReferences: () => row,
	},
};
void notAnArray;

// a type that is not an entity here has no reference resolver
const notAnEntity: Typed = {
	Warehouse: {
		// @ts-expect-error Warehouse's key is resolvable: false
		__resolveReferences: () => [],
	},
	Query: {
		// @ts-expect-error nor has the query root
		__resolveReference: () => null,
	},
};
void notAnEntity;

// a reference resolver annotated with another context is refused
const otherContext: Typed = {
	Product: {
		// @ts-expect-error ctx is FixtureContext
		__resolveReferences: (references, ctx: { other: string }) =>
			references.map(() => (ctx.other ? null : null)),
	},
};
void otherContext;

// a map generated for another context is refused, as with createSchema
createSubgraphSchema<FixtureContext, Typed<{ other: string }>>()({
	typeDefs,
	// @ts-expect-error built for { other: string }, not FixtureContext
	resolvers: {},
});
createSubgraphSchema<FixtureContext, Resolvers<{ other: string }>>()({
	typeDefs,
	// @ts-expect-error built for { other: string }, not FixtureContext
	resolvers: {},
});
// a map wrapped for another context is refused: its batched resolvers expect that context
createSubgraphSchema<
	FixtureContext,
	SubgraphResolvers<{ other: string }, Resolvers>
>()({
	typeDefs,
	// @ts-expect-error __resolveReferences is typed for { other: string }
	resolvers: {},
});
// a map for a supertype of the context is accepted
createSubgraphSchema<FixtureContext, Typed<{ user: { id: string } }>>()({
	typeDefs,
	resolvers: {},
});
// a map needing more than the context provides is refused
createSubgraphSchema<FixtureContext, Typed<FixtureContext & { db: string }>>()({
	typeDefs,
	// @ts-expect-error db is not in FixtureContext
	resolvers: {},
});
// wrapped for a supertype of the context: accepted
createSubgraphSchema<
	FixtureContext,
	SubgraphResolvers<{ user: { id: string } }, Resolvers>
>()({ typeDefs, resolvers: {} });
