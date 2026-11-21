import type {
	EntityKey,
	EntityResolvers,
	SubgraphTypeResolvers,
} from './types';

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
