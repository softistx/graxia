import type { createSchema, SchemaWithContext } from '@softistx/graxia';
import { type GraphQLResolveInfo, Source } from 'graphql';
import {
	createSubgraphSchema,
	type EntityReference,
	entity,
	type FederationVersion,
	federationDirectives,
	type ReferenceResolver,
	type ReferencesResolver,
	type SubgraphResolvers,
	type SubgraphSchemaOptions,
	type SubgraphTypeResolvers,
} from './index';
import type { ReferenceContextCheck } from './types';

type Equal<A, B> =
	(<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
		? true
		: false;
const assertType = <_T extends true>() => {};

type Ctx = { user: { id: string } };
const typeDefs =
	'extend schema @link(url: "https://specs.apollo.dev/federation/v2.9") type Query { me: String }';

// the resolver context is Ctx, and the schema carries it
const schema = createSubgraphSchema<Ctx>()({
	typeDefs: new Source(typeDefs, 'users.graphql'),
	resolvers: {
		Query: {
			me: (_parent, _args, ctx) => {
				assertType<Equal<typeof ctx, Ctx>>();
				return ctx.user.id;
			},
		},
	},
});
assertType<Equal<typeof schema, SchemaWithContext<Ctx>>>();

// an array of sources, an array of maps and `incremental: false` are accepted
createSubgraphSchema<Ctx>()({
	typeDefs: [typeDefs, new Source('type A { id: ID }', 'a.graphql')],
	resolvers: [{ Query: { me: () => 'x' } }, {}],
	incremental: false,
});

// the reference resolvers of an entity get the context; a field resolver beside them is still typed
const entityDefs = `${typeDefs} type Product @key(fields: "id") { id: ID! name: String }`;
createSubgraphSchema<Ctx>()({
	typeDefs: entityDefs,
	resolvers: {
		Product: {
			__resolveReference: (reference, ctx) => {
				assertType<Equal<typeof ctx, Ctx>>();
				return { id: reference.id, owner: ctx.user.id };
			},
			name: (_parent, _args, ctx) => ctx.user.id,
		},
	},
});
createSubgraphSchema<Ctx>()({
	typeDefs: entityDefs,
	resolvers: {
		Product: {
			__resolveReferences: async (references, ctx) => {
				assertType<Equal<typeof ctx, Ctx>>();
				return references.map((reference) => ({ id: reference.id }));
			},
		},
	},
});
const one: ReferenceResolver<Ctx> = (_reference, ctx) => ctx.user;
const many: ReferencesResolver<Ctx> = (references) => references;
const map: SubgraphResolvers<Ctx> = {
	Product: { __resolveReference: one },
	Review: { __resolveReferences: many },
};
void map;
createSubgraphSchema<Ctx>()({
	typeDefs: entityDefs,
	// @ts-expect-error the batched resolver returns an array, one result per reference
	resolvers: {
		Product: {
			__resolveReferences: () => 'none',
		},
	},
});

// a typed map built for another context is refused, as with createSchema
type Typed = {
	Query: { me: (p: unknown, a: unknown, ctx: { db: 1 }) => string };
};
createSubgraphSchema<Ctx, Typed>()({
	typeDefs,
	// @ts-expect-error these resolvers expect { db: 1 }, not Ctx
	resolvers: { Query: { me: (_p, _a, ctx) => String(ctx.db) } },
});

const options: SubgraphSchemaOptions<Typed> = { typeDefs };
void options;

// only the versions the package defines
federationDirectives('v2.3');
// @ts-expect-error not a federation version of this package
federationDirectives('v3.0');
assertType<Equal<'v2.0' extends FederationVersion ? true : false, true>>();

// entity<Ctx>(): the reference is typed from the row and the names of its keys
type ProductRow = { id: string; sku: string; package: string; name: string };
const product = entity<Ctx>()<ProductRow, 'id'>({
	__resolveReference: (reference, ctx, info) => {
		assertType<
			Equal<
				typeof reference,
				{ readonly __typename: string } & Pick<ProductRow, 'id'>
			>
		>();
		assertType<Equal<typeof ctx, Ctx>>();
		assertType<Equal<typeof info, GraphQLResolveInfo>>();
		// @ts-expect-error sku is not the key
		void reference.sku;
		return { id: reference.id, sku: 's', package: 'p', name: ctx.user.id };
	},
	// a field resolver gets the row
	name: (parent, _args, ctx) => {
		assertType<Equal<typeof parent, ProductRow>>();
		assertType<Equal<typeof ctx, Ctx>>();
		return parent.name;
	},
	__isTypeOf: (value) => 'sku' in value,
});
// it goes in the loose map, beside untyped entries
assertType<Equal<typeof product, SubgraphTypeResolvers<Ctx>>>();
createSubgraphSchema<Ctx>()({
	typeDefs: entityDefs,
	resolvers: { Product: product, Query: { me: () => 'x' } },
});

// several keys are a union, a key on several fields a tuple; the batch gets the same references
entity<Ctx>()<ProductRow, 'id' | ['sku', 'package']>({
	__resolveReferences: async (references, ctx) => {
		assertType<
			Equal<
				typeof references,
				readonly EntityReference<ProductRow, 'id' | ['sku', 'package']>[]
			>
		>();
		assertType<Equal<typeof ctx, Ctx>>();
		return references.map((reference) => {
			// @ts-expect-error id is in one of the two keys only, narrow first
			void reference.id;
			if ('id' in reference) return null;
			assertType<Equal<typeof reference.sku, string>>();
			assertType<Equal<typeof reference.package, string>>();
			return new Error('gone');
		});
	},
});

// @ts-expect-error a mistyped key name
entity<Ctx>()<ProductRow, 'idd'>({ __resolveReference: () => null });
// @ts-expect-error a mistyped name in a key on several fields
entity<Ctx>()<ProductRow, ['sku', 'pakage']>({
	__resolveReference: () => null,
});
// @ts-expect-error an entity needs a reference resolver
entity<Ctx>()<ProductRow, 'id'>({ name: (parent) => parent.name });
// @ts-expect-error one of the two, not both
entity<Ctx>()<ProductRow, 'id'>({
	__resolveReference: () => null,
	__resolveReferences: () => [],
});
entity<Ctx>()<ProductRow, 'id'>({
	// @ts-expect-error the entity is the row, not another shape
	__resolveReference: (reference) => ({ id: reference.id }),
});
entity<Ctx>()<ProductRow, 'id'>({
	// @ts-expect-error one result per reference, in an array
	__resolveReferences: () => null,
});
entity<Ctx>()<ProductRow, 'id'>({
	// @ts-expect-error ctx is Ctx
	__resolveReference: (_reference, ctx: { db: 1 }) => (ctx.db ? null : null),
});
entity<Ctx>()<ProductRow, 'id'>({
	__resolveReference: () => null,
	// @ts-expect-error ctx is Ctx in a field resolver too
	name: (_parent, _args, ctx: { db: 1 }) => ctx.db,
});

// SubgraphResolvers<Ctx, R> on a hand-written typed map: the batch follows __resolveReference
type Hand = {
	Product?: {
		__resolveReference?: (
			reference: { id: string },
			ctx: Ctx,
			info: GraphQLResolveInfo,
		) => ProductRow | null | Promise<ProductRow | null>;
		name?: (parent: ProductRow, args: unknown, ctx: Ctx) => string;
	};
	Query?: { me?: (parent: unknown, args: unknown, ctx: Ctx) => string };
};
const hand: SubgraphResolvers<Ctx, Hand> = {
	Product: {
		__resolveReferences: (references, ctx, info) => {
			assertType<Equal<typeof references, readonly { id: string }[]>>();
			assertType<Equal<typeof ctx, Ctx>>();
			assertType<Equal<typeof info, GraphQLResolveInfo>>();
			return references.map(() => null);
		},
	},
	// @ts-expect-error Query has no __resolveReference, so no batched one either
	Query: { __resolveReferences: () => [] },
};
void hand;

// the context of reference resolvers is checked, also when the map has no field resolver
type OnlyReference<C> = {
	Product?: {
		__resolveReference?: (reference: { id: string }, ctx: C) => unknown;
	};
};
createSubgraphSchema<Ctx, OnlyReference<{ db: string }>>()({
	typeDefs: entityDefs,
	// @ts-expect-error __resolveReference expects { db: string }, not Ctx
	resolvers: {},
});
type OnlyReferences = {
	Product?: {
		__resolveReferences?: (
			references: readonly { id: string }[],
			ctx: { db: string },
		) => unknown[];
	};
};
createSubgraphSchema<Ctx, OnlyReferences>()({
	typeDefs: entityDefs,
	// @ts-expect-error __resolveReferences expects { db: string }, not Ctx
	resolvers: {},
});
// the same context, a supertype of it or `any` is accepted, and the batch is added
createSubgraphSchema<Ctx, OnlyReference<Ctx>>()({
	typeDefs: entityDefs,
	resolvers: {
		Product: {
			__resolveReferences: (references, ctx) => {
				assertType<Equal<typeof references, readonly { id: string }[]>>();
				assertType<Equal<typeof ctx, Ctx>>();
				return references;
			},
		},
	},
});
createSubgraphSchema<Ctx, OnlyReference<{ user: object }>>()({
	typeDefs: entityDefs,
	resolvers: {},
});
createSubgraphSchema<Ctx, OnlyReference<any>>()({
	typeDefs: entityDefs,
	resolvers: {},
});
// no declared context: not checked
createSubgraphSchema<unknown, OnlyReference<{ db: string }>>()({
	typeDefs: entityDefs,
	resolvers: {},
});

// entity: any field name but a reserved `__` one
entity<Ctx>()<ProductRow, 'id'>({
	__resolveReference: () => null,
	_Foo: (parent) => parent.id,
	_1: (parent) => parent.id,
	_: (parent) => parent.id,
	_private_name: (parent) => parent.id,
	Name: (parent) => parent.name,
});
entity<Ctx>()<ProductRow, 'id'>({
	__resolveReference: () => null,
	// @ts-expect-error a `__` name is reserved
	__other: () => null,
});
// @ts-expect-error a key has at least one field
entity<Ctx>()<ProductRow, []>({ __resolveReference: () => null });

// The refusal of ReferenceContextCheck carries the property name core's
// ContextCheck gives a mismatched field map: the wording is a copy, pinned here.
{
	type FieldMap = {
		Query: {
			me: (parent: unknown, args: unknown, ctx: { db: string }) => string;
		};
	};
	type ReferenceMap = {
		Product: {
			__resolveReference: (
				reference: { id: string },
				ctx: { db: string },
			) => null;
		};
	};
	type CoreResolvers = Parameters<
		ReturnType<typeof createSchema<Ctx, FieldMap>>
	>[0]['resolvers'];
	type CoreKey = Exclude<keyof CoreResolvers, keyof FieldMap>;
	type FederationKey = keyof ReferenceContextCheck<
		Ctx,
		ReferenceMap
	>['resolvers'];
	assertType<
		Equal<
			CoreKey,
			'createSchema<Ctx>: these resolvers expect another context (see expected)'
		>
	>();
	assertType<Equal<FederationKey, CoreKey>>();
}
