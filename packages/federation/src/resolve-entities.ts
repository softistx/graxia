import { exposedError, type Resolvers } from '@softistx/graxia';
import {
	defaultTypeResolver,
	type GraphQLInterfaceType,
	type GraphQLResolveInfo,
	isInterfaceType,
	isObjectType,
} from 'graphql';
import type { ReferenceEntry, ReferenceRegistry } from './registry';

/**
 * The type name of each entity `_entities` returned, read by `_Entity`'s
 * `__resolveType`. Kept beside the object rather than written on it, so a
 * frozen row or a class instance works and nothing is added to it. An object
 * returned for a second type is not recorded twice: see `finish`.
 */
const typenames = new WeakMap<object, string>();

const REPRESENTATION_FIX =
	'Send representations whose "__typename" is a member of the _Entity union of this subgraph.';

/** The error of a representation `_entities` cannot route, shown to the caller as is. */
function unroutable(typename: unknown): Error {
	return exposedError(
		'BAD_USER_INPUT',
		typeof typename === 'string'
			? `"${typename}" is not an entity of this subgraph, so _entities cannot resolve its representation.`
			: 'A representation needs a "__typename" naming the entity type to resolve.',
		{ fix: REPRESENTATION_FIX },
	);
}

/** The object type an entity interface's value is, by the interface's `__resolveType` (or `__typename` / `__isTypeOf`). */
async function runtimeTypeName(
	value: object,
	type: GraphQLInterfaceType,
	ctx: unknown,
	info: GraphQLResolveInfo,
): Promise<string> {
	const resolveType = type.resolveType ?? defaultTypeResolver;
	const name = await resolveType(value, ctx, info, type);
	const runtime = typeof name === 'string' ? info.schema.getType(name) : null;
	if (!isObjectType(runtime) || !info.schema.isSubType(type, runtime)) {
		throw new Error(
			`The reference resolver of the interface ${type.name} returned a value whose type is not an object type implementing ${type.name} (got ${String(name)}). Give the value a "__typename", or define ${type.name}.__resolveType.`,
		);
	}
	return runtime.name;
}

/**
 * Turns what a reference resolver gave for one representation into the list
 * item: the entity with its type recorded, `null`, or a throw. A promise (an
 * item of a batch may be one) is awaited first. An object already recorded
 * under another type is answered through `Object.create(value)`, which reads
 * the same fields and carries its own type, so one row can stand for two
 * entity types.
 */
async function finish(
	given: unknown,
	typename: string,
	ctx: unknown,
	info: GraphQLResolveInfo,
): Promise<object | null> {
	const value = await given;
	if (value === null || value === undefined) return null;
	if (value instanceof Error) throw value;
	if (typeof value !== 'object') {
		throw new Error(
			`The reference resolver of ${typename} must return an object or null for each representation; it returned a ${typeof value}.`,
		);
	}
	const type = info.schema.getType(typename);
	const name = isInterfaceType(type)
		? await runtimeTypeName(value, type, ctx, info)
		: typename;
	const recorded = typenames.get(value);
	const entity: object =
		recorded === undefined || recorded === name ? value : Object.create(value);
	typenames.set(entity, name);
	return entity;
}

/** Calls a batched resolver once and checks that it answers every reference. */
async function resolveBatch(
	typename: string,
	entry: ReferenceEntry,
	references: readonly unknown[],
	ctx: unknown,
	info: GraphQLResolveInfo,
): Promise<readonly unknown[]> {
	const results = await entry.resolve(references, ctx, info);
	if (!Array.isArray(results) || results.length !== references.length) {
		throw new Error(
			`${typename}.__resolveReferences must return an array with one result per reference, in the order of the references: ${references.length} expected, got ${Array.isArray(results) ? results.length : typeof results}. Return null (or an Error) at the index of a reference that has no entity.`,
		);
	}
	return results;
}

/**
 * Resolves the representations of one `_entities` call. They are grouped by
 * `__typename`: a type with `__resolveReferences` is called once with all of
 * its representations, a type with `__resolveReference` once per
 * representation. The list comes back in the order of the input; an item
 * that fails is an error on its own path and `null` in the data, without
 * failing the others.
 */
export function resolveEntities(
	representations: readonly { readonly __typename?: unknown }[],
	ctx: unknown,
	info: GraphQLResolveInfo,
	registry: ReferenceRegistry,
): readonly unknown[] {
	const out: unknown[] = new Array(representations.length);
	const batches = new Map<string, { at: number[]; references: unknown[] }>();
	representations.forEach((reference, index) => {
		const typename = reference.__typename;
		const entry =
			typeof typename === 'string' ? registry.get(typename) : undefined;
		if (!entry) {
			out[index] = unroutable(typename);
		} else if (entry.kind === 'one') {
			out[index] = (async () =>
				finish(
					await entry.resolve(reference, ctx, info),
					typename as string,
					ctx,
					info,
				))();
		} else {
			const batch = batches.get(typename as string) ?? {
				at: [],
				references: [],
			};
			batches.set(typename as string, batch);
			batch.at.push(index);
			batch.references.push(reference);
		}
	});
	for (const [typename, { at, references }] of batches) {
		const entry = registry.get(typename) as ReferenceEntry;
		const results = resolveBatch(typename, entry, references, ctx, info);
		at.forEach((index, position) => {
			out[index] = results.then((list) =>
				finish(list[position], typename, ctx, info),
			);
		});
	}
	return out;
}

/** The resolvers of `_entities` and of the `_Entity` union. */
export function entityResolvers(
	query: string,
	registry: ReferenceRegistry,
): Resolvers<unknown> {
	return {
		[query]: {
			_entities: (_parent, args, ctx, info) =>
				resolveEntities(args.representations, ctx, info, registry),
		},
		_Entity: {
			__resolveType: (value: object) => typenames.get(value),
		},
	};
}
