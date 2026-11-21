import type { SubgraphTypeDefs } from '../source';

/** One subgraph given to `composeSupergraph`: its name, its url, and its SDL or the file that holds it. */
export type SupergraphSubgraph = {
	/** The subgraph's name in the supergraph (`join__Graph`), unique in the list. */
	readonly name: string;
	/** The url the router calls, written to the supergraph. */
	readonly url: string;
} & (
	| {
			/** The SDL: a string, a graphql `Source` (which names its file), a document, or an array of them. */
			readonly typeDefs: SubgraphTypeDefs;
			readonly file?: undefined;
	  }
	| {
			/** The path of the file holding the SDL, read at composition; errors carry it. */
			readonly file: string;
			readonly typeDefs?: undefined;
	  }
);

/** Where a composition error points in one subgraph's SDL. */
export interface CompositionErrorLocation {
	/** The subgraph the position is in. */
	readonly subgraph: string;
	/** The file: the `file` given, or the name of the `Source`. Absent for SDL given as a string. */
	readonly file?: string;
	/** 1-based line; absent when the composer names a subgraph only. */
	readonly line?: number;
	/** 1-based column, with `line`. */
	readonly column?: number;
}

/** One reason the subgraphs do not compose. */
export interface CompositionError {
	/** The composer's code, such as `INVALID_FIELD_SHARING` or `SATISFIABILITY_ERROR`. */
	readonly code: string;
	/** The composer's message, without its `[subgraph]` prefix. */
	readonly message: string;
	/** What to change, from a table by code. */
	readonly fix: string;
	/** The schema coordinate the message is about (`Product.name`, `Product`), when one was found. */
	readonly coordinate?: string;
	/** Every place found, one per subgraph the message names. */
	readonly locations: readonly CompositionErrorLocation[];
	/** The subgraph of the first location. */
	readonly subgraph?: string;
	/** The file of the first location. */
	readonly file?: string;
	/** The line of the first location. */
	readonly line?: number;
	/** The column of the first location. */
	readonly column?: number;
}

/** A composed supergraph. */
export interface SupergraphSuccess {
	readonly ok: true;
	/** The supergraph SDL, with its `join__` directives. */
	readonly supergraphSdl: string;
	/** The SHA-256 of `supergraphSdl` in hexadecimal: the same subgraphs give the same id. */
	readonly id: string;
	readonly errors?: undefined;
}

/** A refused composition. */
export interface SupergraphFailure {
	readonly ok: false;
	/** At least one error, in the composer's order. */
	readonly errors: readonly CompositionError[];
	readonly supergraphSdl?: undefined;
	readonly id?: undefined;
}

/** What `composeSupergraph` resolves to. */
export type SupergraphResult = SupergraphSuccess | SupergraphFailure;
