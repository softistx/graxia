import {
	createSchema,
	type Resolvers,
	type SchemaOptions,
	type SchemaWithContext,
} from '@softistx/graxia';
import { type DefinitionNode, type DocumentNode, Kind } from 'graphql';
import { AnyScalar } from './any-scalar';
import { assertComposeDirectives, assertDirectivesAvailable } from './checks';
import { federationDefinitions, LINK_DEFINITIONS } from './directives';
import {
	assertReferenceResolvers,
	collectEntities,
	entityDefinitions,
} from './entities';
import { orphanDefinitions } from './extensions';
import { type FederationLink, readFederationLink } from './link';
import { liftReferenceResolvers } from './registry';
import { entityResolvers } from './resolve-entities';
import {
	printSubgraphSdl,
	queryTypeName,
	serviceDefinitions,
	serviceResolvers,
} from './service';
import { type SubgraphTypeDefs, toSubgraphDocument } from './source';
import type { ReferenceContextCheck, SubgraphResolvers } from './types';

/** What `createSubgraphSchema` accepts: `createSchema`'s options, with type definitions that may name their file. */
export type SubgraphSchemaOptions<R> = Omit<SchemaOptions<R>, 'typeDefs'> & {
	/**
	 * The subgraph's SDL, with its `extend schema @link(url: ".../federation/v2.x")`.
	 * Pass `new Source(sdl, 'products.graphql')` so an error names the file.
	 */
	typeDefs: SubgraphTypeDefs;
};

/** The context check `createSchema` puts on `resolvers`, kept for the subgraph's. */
type ContextCheck<Ctx, R> = Pick<
	Parameters<ReturnType<typeof createSchema<Ctx, R>>>[0],
	'resolvers'
>;

/** The name of a directive or type definition, `undefined` for anything else. */
function definedName(definition: DefinitionNode): string | undefined {
	if (definition.kind === Kind.DIRECTIVE_DEFINITION) {
		return `@${definition.name.value}`;
	}
	return 'name' in definition && definition.name && !isExtension(definition)
		? definition.name.value
		: undefined;
}

function isExtension(definition: DefinitionNode): boolean {
	return definition.kind.endsWith('Extension');
}

/** The federation and `@link` definitions the document does not declare itself. */
function missingDefinitions(
	document: DocumentNode,
	link: FederationLink,
): readonly DefinitionNode[] {
	const declared = new Set(document.definitions.map(definedName));
	return [
		...LINK_DEFINITIONS,
		...federationDefinitions(link.version, link.nameOf),
	].filter((definition) => !declared.has(definedName(definition)));
}

/**
 * Builds the `GraphQLSchema` of an Apollo Federation v2 subgraph from SDL and
 * typed resolvers, like `createSchema`. It reads the document's federation
 * `@link`, adds the directive definitions of that version under the names the
 * link gives them (imports, `as:` renames, the `federation__` prefix), and
 * serves `_service { sdl }` with the document as written.
 *
 * A type with a resolvable `@key` is an entity: it joins `union _Entity`,
 * `_entities(representations:)` is added to the query root, and its
 * resolvers carry `__resolveReference` (one representation per call) or
 * `__resolveReferences` (every representation of the type in one call).
 *
 * The second generic takes a typed resolver map, such as the `Resolvers`
 * graphql-codegen generates with `federation: true`. It is wrapped in
 * `SubgraphResolvers<Ctx, R>`, so each entity also accepts a typed
 * `__resolveReferences`; a map typed for another context is refused, its
 * reference resolvers included.
 *
 * @example
 * const schema = createSubgraphSchema<AppContext>()({
 *   typeDefs: new Source(await Bun.file('products.graphql').text(), 'products.graphql'),
 *   resolvers: {
 *     Query: { product: (_, { id }, ctx) => ctx.products.byId(id) },
 *     Product: { __resolveReferences: (refs, ctx) => ctx.products.byIds(refs.map((ref) => ref.id)) },
 *   },
 * });
 * @throws {GraxiaConfigError} on invalid SDL, a missing or wrong federation
 * `@link`, a federation directive the link does not make available, a `@key`
 * naming a field its type does not have, an entity without a reference
 * resolver, or anything `createSchema` refuses. Messages about the SDL start
 * with `file:line:column`.
 */
export function createSubgraphSchema<
	Ctx = unknown,
	R = SubgraphResolvers<Ctx>,
>() {
	return (
		options: SubgraphSchemaOptions<SubgraphResolvers<Ctx, R>> &
			ContextCheck<Ctx, R> &
			ReferenceContextCheck<Ctx, R>,
	): SchemaWithContext<Ctx> => {
		// the checks intersected above are compile-time only
		const {
			typeDefs,
			resolvers: given,
			...rest
		}: SubgraphSchemaOptions<unknown> = options;
		const written = toSubgraphDocument(typeDefs);
		const link = readFederationLink(written);
		assertDirectivesAvailable(written, link);
		assertComposeDirectives(written, link);
		const query = queryTypeName(written);
		const { registry, rest: maps } = liftReferenceResolvers(
			(Array.isArray(given) ? given : given ? [given] : []) as readonly Record<
				string,
				unknown
			>[],
		);
		const entities = collectEntities(written, link);
		assertReferenceResolvers(entities, registry);
		const definitions: DefinitionNode[] = [
			...written.definitions,
			...missingDefinitions(written, link),
			...serviceDefinitions(written, query),
			...entityDefinitions(written, query, entities),
		];
		definitions.push(...orphanDefinitions(definitions));
		const builtIn: Resolvers<unknown>[] = [
			serviceResolvers(query, printSubgraphSdl(written, link)),
		];
		if (entities.objects.length > 0) {
			builtIn.push(entityResolvers(query, registry));
		}
		if (!maps.some((map) => '_Any' in map)) builtIn.push({ _Any: AnyScalar });
		return createSchema<unknown>()({
			...rest,
			typeDefs: { kind: Kind.DOCUMENT, definitions } satisfies DocumentNode,
			resolvers: [...builtIn, ...maps],
		}) as SchemaWithContext<Ctx>;
	};
}
