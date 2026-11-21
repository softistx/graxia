import type { DocumentNode, GraphQLError, Location } from 'graphql';
import { placeIn } from '../source';
import { fileOf, type LoadedSubgraph } from './subgraphs';
import type { CompositionErrorLocation } from './types';

/** What `locate` reads out of one composer error. */
export interface Located {
	/** The message without its `[subgraph]` prefix. */
	readonly message: string;
	readonly coordinate?: string;
	readonly locations: readonly CompositionErrorLocation[];
}

/** `subgraph "a"`, `subgraphs "a" and "b"`, `subgraphs "a", "b" and "c"`. */
const SUBGRAPH_LIST =
	/subgraphs? ("[^"\n]+"(?:(?:, | and |, and )"[^"\n]+")*)/g;
const QUOTED = /"([^"\n]+)"/g;
/** `Type`, `Type.member` or `Type.field(argument:)`. */
const COORDINATE = /^[_A-Za-z]\w*(?:\.[_A-Za-z]\w*(?:\([_A-Za-z]\w*:\))?)?$/;

interface Index {
	/** Every coordinate the document defines, with the location of its name. */
	readonly coordinates: ReadonlyMap<string, Location>;
	/** The sources the document was parsed from. */
	readonly sources: ReadonlySet<unknown>;
}
const indexes = new WeakMap<DocumentNode, Index>();

/**
 * The coordinates and the sources of a document; the first definition of a
 * coordinate wins. A location without its source (a document that went
 * through JSON) is no location.
 */
function indexOf(document: DocumentNode): Index {
	const known = indexes.get(document);
	if (known) return known;
	const coordinates = new Map<string, Location>();
	const sources = new Set<unknown>();
	const add = (
		coordinate: string,
		node: { readonly loc?: Location | undefined },
	) => {
		if (node.loc?.source && !coordinates.has(coordinate)) {
			coordinates.set(coordinate, node.loc);
		}
	};
	for (const definition of document.definitions) {
		if (definition.loc?.source) sources.add(definition.loc.source);
		if (!('name' in definition) || !definition.name) continue;
		if (!definition.kind.includes('Type')) continue;
		const type = definition.name.value;
		add(type, definition.name);
		const members = [
			...('fields' in definition ? (definition.fields ?? []) : []),
			...('values' in definition ? (definition.values ?? []) : []),
		];
		for (const member of members) {
			add(`${type}.${member.name.value}`, member.name);
			const args = 'arguments' in member ? (member.arguments ?? []) : [];
			for (const arg of args) {
				add(`${type}.${member.name.value}(${arg.name.value}:)`, arg.name);
			}
		}
	}
	const index = { coordinates, sources };
	indexes.set(document, index);
	return index;
}

function place(
	subgraph: LoadedSubgraph,
	loc: Location,
): CompositionErrorLocation {
	const { file, line, column } = placeIn(loc.source, loc.start);
	const named = fileOf(file) ?? subgraph.file;
	return {
		subgraph: subgraph.name,
		...(named === undefined ? {} : { file: named }),
		line,
		column,
	};
}

function nameOnly(subgraph: LoadedSubgraph): CompositionErrorLocation {
	return {
		subgraph: subgraph.name,
		...(subgraph.file === undefined ? {} : { file: subgraph.file }),
	};
}

/** The subgraphs an error names: the composer's own field, or the names its message quotes after "subgraph". */
function namedIn(
	error: GraphQLError,
	subgraphs: readonly LoadedSubgraph[],
): readonly LoadedSubgraph[] {
	const byName = new Map(
		subgraphs.map((subgraph) => [subgraph.name, subgraph]),
	);
	const own = error.extensions?.['subgraphName'];
	const names =
		typeof own === 'string'
			? [own]
			: [...error.message.matchAll(SUBGRAPH_LIST)].flatMap(([, list = '']) =>
					[...list.matchAll(QUOTED)].map(([, name = '']) => name),
				);
	return [...new Set(names)].flatMap((name) => byName.get(name) ?? []);
}

/**
 * The composer's own position, when it is in the SDL of this subgraph: its
 * source is one the document was parsed from, or is named as the subgraph's
 * file. A node the composer built, or a definition added to the document
 * (graxia's own `@cost`), points into another source and is not used.
 */
function givenIn(
	error: GraphQLError,
	subgraph: LoadedSubgraph,
): Location | undefined {
	const { sources } = indexOf(subgraph.document);
	return error.nodes?.find(
		({ loc }) =>
			loc?.source &&
			(sources.has(loc.source) ||
				(subgraph.file !== undefined && loc.source.name === subgraph.file)),
	)?.loc;
}

/** The first coordinate quoted in the message that one of the subgraphs defines. */
function coordinateIn(
	message: string,
	subgraphs: readonly LoadedSubgraph[],
): string | undefined {
	const quoted = message.replace(SUBGRAPH_LIST, '').matchAll(QUOTED);
	for (const [, token = ''] of quoted) {
		if (!COORDINATE.test(token)) continue;
		if (
			subgraphs.some(({ document }) => indexOf(document).coordinates.has(token))
		) {
			return token;
		}
	}
	return undefined;
}

/**
 * Maps a composer error to the subgraphs it names and a position in each. The
 * composer's own position is used when it gives one; otherwise the first
 * schema coordinate quoted in the message (`"Product.name"`) is looked up in
 * the SDL of each subgraph named, falling back to the coordinate's type. An
 * error that names no subgraph is placed in the ones that define its
 * coordinate. This is a heuristic on the message: an error whose coordinate
 * is not found still names its subgraph and file, without a line.
 */
export function locate(
	error: GraphQLError,
	subgraphs: readonly LoadedSubgraph[],
): Located {
	const named = namedIn(error, subgraphs);
	const [only] = named;
	const message =
		only && error.message.startsWith(`[${only.name}] `)
			? error.message.slice(only.name.length + 3)
			: error.message;
	const candidates = named.length > 0 ? named : subgraphs;
	const coordinate = coordinateIn(message, candidates);
	const found = coordinate === undefined ? {} : { coordinate };
	const given = only && named.length === 1 ? givenIn(error, only) : undefined;
	if (only && given) {
		return { message, ...found, locations: [place(only, given)] };
	}
	// the type stands in for a coordinate only in a subgraph the error names
	const type = named.length > 0 ? coordinate?.split('.')[0] : undefined;
	const locations = candidates.flatMap((subgraph) => {
		const { coordinates } = indexOf(subgraph.document);
		const loc =
			(coordinate === undefined ? undefined : coordinates.get(coordinate)) ??
			(type === undefined ? undefined : coordinates.get(type));
		if (loc) return [place(subgraph, loc)];
		return named.length > 0 ? [nameOnly(subgraph)] : [];
	});
	return { message, ...found, locations };
}
