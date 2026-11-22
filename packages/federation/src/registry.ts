import { GraxiaConfigError, type Resolvers } from '@softistx/graxia';
import { GraphQLScalarType } from 'graphql';

type Fn = (...args: readonly unknown[]) => unknown;

/** How one entity type answers its representations. */
export type ReferenceEntry =
	| { readonly kind: 'one'; readonly resolve: Fn }
	| { readonly kind: 'many'; readonly resolve: Fn };

/** The reference resolvers of a schema, by type name. */
export type ReferenceRegistry = ReadonlyMap<string, ReferenceEntry>;

const KEYS = {
	__resolveReference: 'one',
	__resolveReferences: 'many',
} as const;

type Loose = Record<string, unknown>;

const isTypeMap = (value: unknown): value is Loose =>
	typeof value === 'object' &&
	value !== null &&
	!(value instanceof GraphQLScalarType);

/**
 * Takes `__resolveReference` and `__resolveReferences` out of the resolver
 * maps, since `createSchema` refuses a `__` key it does not know. The rest
 * goes to `createSchema` untouched; a type keeps its (possibly empty) entry,
 * so an unknown type name is still reported.
 * @throws {GraxiaConfigError} when one is not a function, is defined twice,
 * or a type defines both.
 */
export function liftReferenceResolvers(maps: readonly Loose[]): {
	readonly registry: ReferenceRegistry;
	readonly rest: readonly Resolvers<unknown>[];
} {
	const registry = new Map<string, ReferenceEntry>();
	const rest = maps.map((map) => {
		const out: Loose = {};
		for (const [type, value] of Object.entries(map)) {
			if (!isTypeMap(value)) {
				out[type] = value;
				continue;
			}
			const fields: Loose = { ...value };
			for (const [key, kind] of Object.entries(KEYS)) {
				const resolve = fields[key];
				delete fields[key];
				if (resolve === undefined) continue;
				if (typeof resolve !== 'function') {
					throw new GraxiaConfigError(
						`Resolver ${type}.${key} must be a function`,
					);
				}
				const existing = registry.get(type);
				if (existing) {
					throw new GraxiaConfigError(
						existing.kind === kind
							? `Resolver ${type}.${key} is defined more than once`
							: `${type} defines both __resolveReference and __resolveReferences. Keep one: __resolveReferences is called once per _entities request with every representation of ${type}, __resolveReference once per representation.`,
					);
				}
				registry.set(type, { kind, resolve: resolve as Fn });
			}
			out[type] = fields;
		}
		return out as Resolvers<unknown>;
	});
	return { registry, rest };
}
