import type { IsTypeOf, TypeResolver } from '@softistx/graxia';
import type { GraphQLResolveInfo } from 'graphql';
import type { ReferenceResult, SubgraphTypeResolvers } from './types';

type MaybePromise<T> = T | Promise<T>;

/**
 * The key of an entity for {@link entity}: a field of the row, or a tuple of
 * fields for a key on several (`@key(fields: "sku package")` is
 * `['sku', 'package']`). A union gives one member per `@key`.
 */
export type EntityKey<Row> = keyof Row | readonly [keyof Row, ...(keyof Row)[]];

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

type Digit = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9';

/** The name of a field: any name but one starting with `__`, which graphql reserves. */
type FieldName =
	| `${Letter | Uppercase<Letter>}${string}`
	| `_${Letter | Uppercase<Letter> | Digit}${string}`;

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
	/** The field named `_` alone, which no pattern of an index signature can name. */
	_?: (parent: Row, args: any, ctx: Ctx, info: GraphQLResolveInfo) => unknown;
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

/**
 * Types the resolvers of one entity without codegen: give the row the entity
 * resolves to and the fields of its `@key`s, and the `reference` of
 * `__resolveReference` (or each of `__resolveReferences`) is `__typename`
 * plus those fields of the row. A key name the row does not have is a
 * compile error, and so is an entity with neither reference resolver, or
 * both. Field resolvers get the row as their parent.
 *
 * A key on several fields is a tuple; several `@key`s are a union, and the
 * reference is then one shape or the other. It returns its argument: the
 * `@key` of the SDL is still what the router sends, so keep the two alike.
 *
 * @example
 * // type Product @key(fields: "id") @key(fields: "sku package")
 * const resolvers: SubgraphResolvers<AppContext> = {
 *   Product: entity<AppContext>()<ProductRow, 'id' | ['sku', 'package']>({
 *     __resolveReference: (reference, ctx) =>
 *       'id' in reference
 *         ? ctx.products.byId(reference.id)
 *         : ctx.products.bySku(reference.sku, reference.package),
 *     name: (product) => product.name,
 *   }),
 * };
 */
export function entity<Ctx = unknown>() {
	return <Row, Key extends EntityKey<Row>>(
		resolvers: EntityResolvers<Ctx, Row, Key>,
	): SubgraphTypeResolvers<Ctx> => resolvers as SubgraphTypeResolvers<Ctx>;
}
