import {
	type EnumValues,
	GraxiaConfigError,
	type Resolvers,
	type TypeResolvers,
} from '@softistx/graxia';
import { GraphQLScalarType } from 'graphql';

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
export type SubgraphResolvers<Ctx> = {
	[type: string]: SubgraphTypeResolvers<Ctx> | GraphQLScalarType | EnumValues;
};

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
