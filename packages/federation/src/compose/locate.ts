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

type Index = ReadonlyMap<string, Location>;
const indexes = new WeakMap<DocumentNode, Index>();

/** Every coordinate a document defines, with the location of its name; the first definition wins. */
function indexOf(document: DocumentNode): Index {
	const known = indexes.get(document);
	if (known) return known;
	const index = new Map<string, Location>();
	const add = (
		coordinate: string,
		node: { readonly loc?: Location | undefined },
	) => {
		if (node.loc && !index.has(coordinate)) index.set(coordinate, node.loc);
	};
	for (const definition of document.definitions) {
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

/** The first coordinate quoted in the message that one of the subgraphs defines. */
function coordinateIn(
	message: string,
	subgraphs: readonly LoadedSubgraph[],
): string | undefined {
	const quoted = message.replace(SUBGRAPH_LIST, '').matchAll(QUOTED);
	for (const [, token = ''] of quoted) {
		if (!COORDINATE.test(token)) continue;
		if (subgraphs.some(({ document }) => indexOf(document).has(token))) {
			return token;
		}
	}
	return undefined;
}

/**
 * Maps a composer error to the subgraphs it names and a position in each. The
 * composer's own position is used when it gives one; otherwise the first
 * schema coordinate quoted in the message (`"Product.name"`) is looked up in
 * the SDL of each subgraph named, falling back to the coordinate's type. This
 * is a heuristic on the message: an error whose coordinate is not found still
 * names its subgraph and file, without a line.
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
	const given = error.nodes?.find((node) => node.loc)?.loc;
	if (only && named.length === 1 && given) {
		return { message, ...found, locations: [place(only, given)] };
	}
	const type = coordinate?.split('.')[0];
	const locations = candidates.flatMap((subgraph) => {
		const index = indexOf(subgraph.document);
		const loc =
			(coordinate === undefined ? undefined : index.get(coordinate)) ??
			(type === undefined ? undefined : index.get(type));
		if (loc) return [place(subgraph, loc)];
		return named.length > 0 ? [nameOnly(subgraph)] : [];
	});
	return { message, ...found, locations };
}
