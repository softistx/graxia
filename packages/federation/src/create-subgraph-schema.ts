import {
	createSchema,
	type Resolvers,
	type SchemaOptions,
	type SchemaWithContext,
} from '@softistx/graxia';
import { type DefinitionNode, type DocumentNode, Kind } from 'graphql';
import { federationDefinitions, LINK_DEFINITIONS } from './directives';
import {
	assertComposeDirectives,
	assertFederationDirectivesAvailable,
	type FederationLink,
	readFederationLink,
} from './link';
import {
	printSubgraphSdl,
	queryTypeName,
	serviceDefinitions,
	serviceResolvers,
} from './service';
import { type SubgraphTypeDefs, toSubgraphDocument } from './source';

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
 * @example
 * const schema = createSubgraphSchema<AppContext>()({
 *   typeDefs: new Source(await Bun.file('products.graphql').text(), 'products.graphql'),
 *   resolvers: { Query: { product: (_, { id }, ctx) => ctx.products.byId(id) } },
 * });
 * @throws {GraxiaConfigError} on invalid SDL, a missing or wrong federation
 * `@link`, a federation directive the link does not make available, or
 * anything `createSchema` refuses. Messages about the SDL start with
 * `file:line:column`.
 */
export function createSubgraphSchema<Ctx = unknown, R = Resolvers<Ctx>>() {
	return (
		options: SubgraphSchemaOptions<R> & ContextCheck<Ctx, R>,
	): SchemaWithContext<Ctx> => {
		const written = toSubgraphDocument(options.typeDefs);
		const link = readFederationLink(written);
		assertFederationDirectivesAvailable(written, link);
		assertComposeDirectives(written, link);
		const query = queryTypeName(written);
		const document: DocumentNode = {
			kind: Kind.DOCUMENT,
			definitions: [
				...written.definitions,
				...missingDefinitions(written, link),
				...serviceDefinitions(written, query),
			],
		};
		const given = options.resolvers;
		const maps = (
			Array.isArray(given) ? given : given ? [given] : []
		) as readonly Resolvers<unknown>[];
		return createSchema<unknown>()({
			typeDefs: document,
			resolvers: [serviceResolvers(query, printSubgraphSdl(written)), ...maps],
			...(options.incremental === false ? { incremental: false } : {}),
		}) as SchemaWithContext<Ctx>;
	};
}
