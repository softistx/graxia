import { GraxiaConfigError } from '@softistx/graxia';
import { type DocumentNode, GraphQLError, Kind, Source, visit } from 'graphql';
import { readFederationLink } from '../link';
import { localCostDefinitions } from '../local-cost';
import {
	placeIn,
	type SubgraphTypeDefs,
	sourceNameOf,
	toSubgraphDocument,
} from '../source';
import type { CompositionError, SupergraphSubgraph } from './types';

/** A subgraph ready for the composer. */
export interface LoadedSubgraph {
	readonly name: string;
	readonly url: string;
	readonly document: DocumentNode;
	/** The file its errors name: the `file` given or its first `Source`. */
	readonly file?: string;
}

/** The name given to SDL passed as a string, which has no file. */
const INLINE = '<typeDefs>';
/** Source names that are not files: ours, and graphql's default. */
const NOT_A_FILE: ReadonlySet<string> = new Set([INLINE, 'GraphQL request']);
const EXAMPLE = `composeSupergraph([{ name: 'products', url: 'http://products.internal/graphql', file: 'products.graphql' }])`;

/** The source's name when it is a file's, `undefined` for SDL given as a string. */
export function fileOf(name: string | undefined): string | undefined {
	return name === undefined || NOT_A_FILE.has(name) ? undefined : name;
}

/**
 * Refuses a wrong list before anything is read.
 * @throws {GraxiaConfigError} on a list that is empty, a missing or repeated
 * name, a missing url, both or neither of `typeDefs` and `file`.
 */
export function assertShape(subgraphs: readonly SupergraphSubgraph[]): void {
	if (!Array.isArray(subgraphs) || subgraphs.length === 0) {
		throw new GraxiaConfigError(
			`composeSupergraph takes at least one subgraph: ${EXAMPLE}`,
		);
	}
	const seen = new Set<string>();
	for (const [index, subgraph] of subgraphs.entries()) {
		const { name, url, typeDefs, file } = subgraph;
		if (typeof name !== 'string' || name.trim() === '') {
			throw new GraxiaConfigError(
				`composeSupergraph: subgraphs[${index}] needs a "name", such as "products".`,
			);
		}
		if (seen.has(name)) {
			throw new GraxiaConfigError(
				`composeSupergraph: two subgraphs are named "${name}". Give each subgraph its own name.`,
			);
		}
		seen.add(name);
		if (typeof url !== 'string' || url.trim() === '') {
			throw new GraxiaConfigError(
				`composeSupergraph: the subgraph "${name}" needs a "url", such as "http://${name}.internal/graphql".`,
			);
		}
		if ((typeDefs === undefined) === (file === undefined)) {
			throw new GraxiaConfigError(
				`composeSupergraph: the subgraph "${name}" takes either "typeDefs" (its SDL) or "file" (the path of its SDL), not ${typeDefs === undefined ? 'neither' : 'both'}.`,
			);
		}
	}
}

async function sdlOf(subgraph: SupergraphSubgraph): Promise<SubgraphTypeDefs> {
	const { name, file, typeDefs } = subgraph;
	if (file === undefined) {
		const entries = Array.isArray(typeDefs) ? typeDefs : [typeDefs];
		return entries.map((entry: string | Source | DocumentNode) =>
			typeof entry === 'string' ? new Source(entry, INLINE) : entry,
		);
	}
	const handle = Bun.file(file);
	if (!(await handle.exists())) {
		throw new GraxiaConfigError(
			`composeSupergraph: the file "${file}" of the subgraph "${name}" does not exist. The path is relative to the working directory (${process.cwd()}).`,
		);
	}
	return new Source(await handle.text(), file);
}

/** A syntax error of one subgraph, as a composition error with its position. */
function syntaxError(name: string, cause: GraphQLError): CompositionError {
	const offset = cause.positions?.[0];
	const place =
		cause.source && offset !== undefined
			? placeIn(cause.source, offset)
			: undefined;
	const file = fileOf(place?.file ?? cause.source?.name);
	const location = {
		subgraph: name,
		...(file === undefined ? {} : { file }),
		...(place ? { line: place.line, column: place.column } : {}),
	};
	return {
		code: 'INVALID_GRAPHQL',
		message: cause.message,
		fix: 'Correct the syntax at this position: the SDL of a subgraph must parse on its own.',
		locations: [location],
		...location,
	};
}

/**
 * `document` without the locations that lost their source (a document that
 * went through JSON): graphql cannot build an error over such a node, so the
 * composer would throw instead of reporting.
 */
function withoutBareLocations(document: DocumentNode): DocumentNode {
	const bare = document.definitions.some(({ loc }) => loc && !loc.source);
	if (!bare) return document;
	return visit(document, {
		enter: (node) =>
			node.loc && !node.loc.source ? { ...node, loc: undefined } : undefined,
	});
}

/**
 * `document` with graxia's own `@cost` and `@listSize` defined, when it
 * applies them without an import. The SDL of a subgraph that is not a graxia
 * one gets them too: nothing tells the two apart.
 */
function withLocalCost(document: DocumentNode): DocumentNode {
	try {
		const local = localCostDefinitions(document, readFederationLink(document));
		return local.length === 0
			? document
			: {
					kind: Kind.DOCUMENT,
					definitions: [...document.definitions, ...local],
				};
	} catch (cause) {
		// no federation @link, or one graxia refuses: the composer says so
		if (cause instanceof GraxiaConfigError) return document;
		throw cause;
	}
}

/**
 * Reads and parses every subgraph of a list `assertShape` accepted. A syntax
 * error is reported per subgraph instead of thrown, so one call lists them
 * all.
 * @throws {GraxiaConfigError} on a file that does not exist.
 */
export async function loadSubgraphs(
	subgraphs: readonly SupergraphSubgraph[],
): Promise<{
	loaded: readonly LoadedSubgraph[];
	errors: readonly CompositionError[];
}> {
	const loaded: LoadedSubgraph[] = [];
	const errors: CompositionError[] = [];
	for (const subgraph of subgraphs) {
		const { name, url } = subgraph;
		const typeDefs = await sdlOf(subgraph);
		try {
			const document = withoutBareLocations(toSubgraphDocument(typeDefs));
			const file = subgraph.file ?? fileOf(sourceNameOf(document));
			loaded.push({
				name,
				url,
				document: withLocalCost(document),
				...(file === undefined ? {} : { file }),
			});
		} catch (cause) {
			const syntax = (cause as { cause?: unknown }).cause;
			if (!(syntax instanceof GraphQLError)) throw cause;
			errors.push(syntaxError(name, syntax));
		}
	}
	return { loaded, errors };
}
