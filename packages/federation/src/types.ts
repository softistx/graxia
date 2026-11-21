import type {
	EnumValues,
	IsTypeOf,
	TypeResolver,
	TypeResolvers,
} from '@softistx/graxia';
import type { GraphQLResolveInfo, GraphQLScalarType } from 'graphql';

type MaybePromise<T> = T | Promise<T>;

/**
 * `__resolveReference` of an entity: from one representation (`__typename`
 * and the fields of a key) to the entity, or `null` when there is none.
 * `reference` and `info` are loosely typed so the key can live beside field
 * resolvers in one map; `ctx` is the schema's context.
 */
export type ReferenceResolver<Ctx> = (
	reference: any,
	ctx: Ctx,
	info: any,
) => unknown;

/**
 * `__resolveReferences` of an entity: every representation of the type in
 * one `_entities` call, answered in one go. It returns one result per
 * reference, in the same order: the entity, `null`, or an `Error` for an
 * item that failed.
 */
export type ReferencesResolver<Ctx> = (
	references: readonly any[],
	ctx: Ctx,
	info: any,
) => readonly unknown[] | Promise<readonly unknown[]>;

/** The resolvers of one type of a subgraph: its fields, and its reference resolver when it is an entity. */
export type SubgraphTypeResolvers<Ctx> = TypeResolvers<Ctx> & {
	/** Resolves one representation. Define this or `__resolveReferences`, not both. */
	__resolveReference?: ReferenceResolver<Ctx>;
	/** Resolves all the representations of the type in one call. */
	__resolveReferences?: ReferencesResolver<Ctx>;
};

/** The loose resolver map of a subgraph: graxia's `Resolvers`, plus the reference resolvers of its entities. */
type LooseSubgraphResolvers<Ctx> = {
	[type: string]: SubgraphTypeResolvers<Ctx> | GraphQLScalarType | EnumValues;
};

/**
 * One slot of what `__resolveReferences` returns: what `__resolveReference`
 * resolves to, or an `Error` for an item that failed, or a promise of either.
 */
export type ReferenceResult<Result> =
	| Result
	| Error
	| PromiseLike<Result | Error>;

/** The batched resolver that matches a typed `__resolveReference`: same reference, same result, per item. */
type BatchedResolver<Ctx, One> = One extends (
	reference: infer Reference,
	ctx: any,
	info: infer Info,
) => infer Result
	? (
			references: readonly Reference[],
			ctx: Ctx,
			info: Info,
		) => MaybePromise<readonly ReferenceResult<Awaited<Result>>[]>
	: never;

/** A generated type map, with `__resolveReferences` added when it has `__resolveReference`. */
type WithBatchedResolver<Ctx, Type> = Type extends {
	__resolveReference?: infer One;
}
	? '__resolveReference' extends keyof Type
		? Type & {
				/**
				 * Resolves all the representations of the type in one call: one
				 * result per reference, in the same order. Define this or
				 * `__resolveReference`, not both.
				 */
				__resolveReferences?: BatchedResolver<Ctx, NonNullable<One>>;
			}
		: Type
	: Type;

/**
 * The resolver map of a subgraph.
 *
 * `SubgraphResolvers<Ctx>` is the loose map: graxia's `Resolvers`, plus
 * `__resolveReference` and `__resolveReferences` on its entities, with an
 * `any` reference.
 *
 * `SubgraphResolvers<Ctx, R>` takes the `Resolvers` type graphql-codegen
 * generates with `federation: true`, where `__resolveReference` gets a
 * reference typed from the `@key`s of its entity, and adds the batched
 * `__resolveReferences` with the same reference and result types.
 *
 * @example
 * import type { Resolvers } from './generated';
 *
 * const resolvers: SubgraphResolvers<AppContext, Resolvers> = {
 *   Product: {
 *     // references: readonly ({ __typename: 'Product' } & { id: string })[]
 *     __resolveReferences: (references, ctx) => ctx.products.byIds(references.map((r) => r.id)),
 *   },
 * };
 * createSubgraphSchema<AppContext, SubgraphResolvers<AppContext, Resolvers>>()({ typeDefs, resolvers });
 */
export type SubgraphResolvers<Ctx, R = never> = [R] extends [never]
	? LooseSubgraphResolvers<Ctx>
	: { [Type in keyof R]: WithBatchedResolver<Ctx, R[Type]> };

/**
 * The key of an entity for {@link entity}: a field of the row, or a tuple of
 * fields for a key on several (`@key(fields: "sku package")` is
 * `['sku', 'package']`). A union gives one member per `@key`.
 */
export type EntityKey<Row> = keyof Row | readonly (keyof Row)[];

/**
 * The representation a reference resolver gets, typed from the entity's row
 * and keys: `__typename`, and the fields of one of the keys.
 */
export type EntityReference<Row, Key extends EntityKey<Row>> = {
	readonly __typename: string;
} & (Key extends readonly (infer Field)[]
	? Pick<Row, Field & keyof Row>
	: Key extends keyof Row
		? Pick<Row, Key>
		: never);

type Letter =
	| 'a'
	| 'b'
	| 'c'
	| 'd'
	| 'e'
	| 'f'
	| 'g'
	| 'h'
	| 'i'
	| 'j'
	| 'k'
	| 'l'
	| 'm'
	| 'n'
	| 'o'
	| 'p'
	| 'q'
	| 'r'
	| 's'
	| 't'
	| 'u'
	| 'v'
	| 'w'
	| 'x'
	| 'y'
	| 'z';

/**
 * The name of a field: a name that does not start with `__`, which graphql
 * reserves. (A name starting with one `_` then a capital or a digit is not
 * covered: write such a resolver in the loose map.)
 */
type FieldName =
	| `${Letter | Uppercase<Letter>}${string}`
	| `_${Letter}${string}`;

/**
 * What {@link entity} takes: the field resolvers of an entity, whose parent
 * is the row, and one of the two reference resolvers, whose reference is
 * typed from the keys.
 */
export type EntityResolvers<Ctx, Row, Key extends EntityKey<Row>> = {
	[field: FieldName]:
		| ((parent: Row, args: any, ctx: Ctx, info: GraphQLResolveInfo) => unknown)
		| undefined;
} & {
	__resolveType?: TypeResolver;
	__isTypeOf?: IsTypeOf;
} & (
		| {
				/** Resolves one representation to the row, or `null` when there is none. */
				__resolveReference: (
					reference: EntityReference<Row, Key>,
					ctx: Ctx,
					info: GraphQLResolveInfo,
				) => MaybePromise<Row | null | undefined>;
				__resolveReferences?: never;
		  }
		| {
				/** Resolves every representation of the type in one call: one result per reference, in the same order. */
				__resolveReferences: (
					references: readonly EntityReference<Row, Key>[],
					ctx: Ctx,
					info: GraphQLResolveInfo,
				) => MaybePromise<readonly ReferenceResult<Row | null | undefined>[]>;
				__resolveReference?: never;
		  }
	);
