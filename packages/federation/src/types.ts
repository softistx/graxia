import type { EnumValues, TypeResolvers } from '@softistx/graxia';
import type { GraphQLScalarType } from 'graphql';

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

/**
 * A generated type map, with `__resolveReferences` added when it has
 * `__resolveReference`. A map that already has it is left as it is, so
 * wrapping twice changes nothing.
 */
type WithBatchedResolver<Ctx, Type> = Type extends {
	__resolveReference?: infer One;
}
	? '__resolveReference' extends keyof Type
		? '__resolveReferences' extends keyof Type
			? Type
			: Type & {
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
 * // createSubgraphSchema wraps its second generic itself
 * createSubgraphSchema<AppContext, Resolvers>()({ typeDefs, resolvers });
 */
export type SubgraphResolvers<Ctx, R = never> = [R] extends [never]
	? LooseSubgraphResolvers<Ctx>
	: string extends keyof R
		? R
		: { [Type in keyof R]: WithBatchedResolver<Ctx, R[Type]> };

type IsAny<T> = 0 extends 1 & T ? true : false;
type ReferenceContextOf<Resolve> = Resolve extends (
	reference: any,
	ctx: infer C,
	...rest: any[]
) => any
	? IsAny<C> extends true
		? never
		: C
	: never;
type TypeReferenceContext<Type> = Type extends {
	__resolveReference?: infer One;
	__resolveReferences?: infer Many;
}
	? ReferenceContextOf<One> | ReferenceContextOf<Many>
	: never;
type Intersect<U> = (U extends unknown ? (u: U) => void : never) extends (
	u: infer I,
) => void
	? I
	: never;

/**
 * The context the reference resolvers of a map expect: the intersection of
 * the second parameters of its `__resolveReference` and
 * `__resolveReferences` (`unknown` when none declares one; `any` ones are
 * ignored).
 */
export type ReferencesContext<R> = [
	{ [Type in keyof R]-?: TypeReferenceContext<R[Type]> }[keyof R],
] extends [never]
	? unknown
	: Intersect<{ [Type in keyof R]-?: TypeReferenceContext<R[Type]> }[keyof R]>;

/**
 * Intersected into the options of `createSubgraphSchema`: refuses a map whose
 * reference resolvers were typed for a context `Ctx` does not satisfy.
 * `createSchema`'s own check reads the field resolvers and skips `__` keys;
 * this one reports the same missing property, so one troubleshooting entry
 * covers both.
 */
export type ReferenceContextCheck<Ctx, R> = unknown extends Ctx
	? unknown
	: [Ctx] extends [ReferencesContext<R>]
		? unknown
		: {
				resolvers: {
					readonly 'createSchema<Ctx>: these resolvers expect another context (see expected)': {
						expected: ReferencesContext<R>;
						actual: Ctx;
					};
				};
			};
