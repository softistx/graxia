import { GraxiaConfigError } from '@softistx/graxia';
import {
	type DocumentNode,
	GraphQLError,
	getLocation,
	Kind,
	type Location,
	parse,
	Source,
} from 'graphql';

/**
 * The SDL of a subgraph: a string, a graphql `Source` (which names its file,
 * for error messages), a parsed document, or an array of them.
 */
export type SubgraphTypeDefs =
	| string
	| Source
	| DocumentNode
	| readonly (string | Source | DocumentNode)[];

/** A position in a source: its name and a 1-based line and column. */
export interface SourcePlace {
	readonly file: string;
	readonly line: number;
	readonly column: number;
}

/** The place of an offset in a source, counting the source's own `locationOffset`. */
export function placeIn(source: Source, offset: number): SourcePlace {
	const { line, column } = getLocation(source, offset);
	const first = source.locationOffset;
	return {
		file: source.name,
		line: line + first.line - 1,
		column: line === 1 ? column + first.column - 1 : column,
	};
}

/** `file:line:column` of an offset in a source. */
function position(source: Source, offset: number): string {
	const { file, line, column } = placeIn(source, offset);
	return `${file}:${line}:${column}`;
}

/**
 * `file:line:column` of a node, or `undefined` for a node parsed without
 * locations or whose location has lost its source (a document that went
 * through JSON).
 */
export function positionOf(node: {
	readonly loc?: Location | undefined;
}): string | undefined {
	return node.loc?.source
		? position(node.loc.source, node.loc.start)
		: undefined;
}

/** The file name of the first definition parsed with locations, for an error about the whole document. */
export function sourceNameOf(document: DocumentNode): string | undefined {
	return document.definitions.find((definition) => definition.loc?.source)?.loc
		?.source.name;
}

/** A `GraxiaConfigError` whose message starts with the node's `file:line:column`. */
export function errorAt(
	node: { readonly loc?: Location | undefined } | undefined,
	message: string,
	options?: ErrorOptions,
): GraxiaConfigError {
	const where = node ? positionOf(node) : undefined;
	return new GraxiaConfigError(
		where ? `${where}: ${message}` : message,
		options,
	);
}

function syntaxError(cause: GraphQLError, source: Source): GraxiaConfigError {
	const offset = cause.positions?.[0];
	const where = offset === undefined ? source.name : position(source, offset);
	return new GraxiaConfigError(`${where}: ${cause.message}`, { cause });
}

/**
 * Parses every entry with its locations and concatenates them into one
 * document. A string is named `typeDefs` (or `typeDefs[i]` in an array); a
 * `Source` keeps its own name.
 * @throws {GraxiaConfigError} on a syntax error, with the file, line and column.
 */
export function toSubgraphDocument(typeDefs: SubgraphTypeDefs): DocumentNode {
	const entries: readonly (string | Source | DocumentNode)[] = Array.isArray(
		typeDefs,
	)
		? typeDefs
		: [typeDefs as string | Source | DocumentNode];
	const definitions = entries.flatMap((entry, index) => {
		if (typeof entry !== 'string' && !(entry instanceof Source)) {
			return entry.definitions;
		}
		const name = entries.length === 1 ? 'typeDefs' : `typeDefs[${index}]`;
		const source = typeof entry === 'string' ? new Source(entry, name) : entry;
		try {
			return parse(source).definitions;
		} catch (cause) {
			if (cause instanceof GraphQLError) throw syntaxError(cause, source);
			throw cause;
		}
	});
	return { kind: Kind.DOCUMENT, definitions };
}
