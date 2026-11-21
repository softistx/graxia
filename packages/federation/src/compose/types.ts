import type { GraphQLSchema, SchemaChange } from 'graphql';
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

/** One reason a supergraph SDL cannot be reduced to its API schema. */
export interface ApiSchemaError {
	/**
	 * `INVALID_GRAPHQL` for SDL that does not parse, `INVALID_API_SCHEMA` for
	 * SDL that parses and whose public part is not a valid schema.
	 */
	readonly code: 'INVALID_GRAPHQL' | 'INVALID_API_SCHEMA';
	/** graphql's message. */
	readonly message: string;
	/** What to change. */
	readonly fix: string;
	/** The name of the `Source` given. Absent for SDL given as a string. */
	readonly file?: string;
	/** 1-based line; absent when graphql gives no position. */
	readonly line?: number;
	/** 1-based column, with `line`. */
	readonly column?: number;
}

/** What `apiSchemaFromSupergraph` returns. */
export type ApiSchemaResult =
	| {
			readonly ok: true;
			/** The schema a client of the router sees. */
			readonly schema: GraphQLSchema;
			readonly errors?: undefined;
	  }
	| {
			readonly ok: false;
			/** At least one error. */
			readonly errors: readonly ApiSchemaError[];
			readonly schema?: undefined;
	  };

/** An `ApiSchemaError` of one of the two supergraphs given to `checkSupergraph`. */
export interface SupergraphCheckError extends ApiSchemaError {
	/** The supergraph the error is in. */
	readonly supergraph: 'previous' | 'next';
}

/**
 * How a change weighs on the operations clients already send: `breaking`
 * refuses or changes some of them, `dangerous` can change what they get,
 * `safe` leaves them as they are.
 */
export type SupergraphChangeSeverity = 'breaking' | 'dangerous' | 'safe';

/** One difference between the API schemas of two supergraphs. */
export interface SupergraphChange {
	readonly severity: SupergraphChangeSeverity;
	/** graphql's change type, such as `FIELD_REMOVED` or `ARG_CHANGED_KIND`. */
	readonly type: SchemaChange['type'];
	/** graphql's description, such as `Field Product.name was removed.` */
	readonly message: string;
	/** What to do about it, from a table by type. */
	readonly fix: string;
}

/** Two supergraphs compared. `ok` says the comparison ran, not that nothing breaks: read `breaking`. */
export interface SupergraphCheckSuccess {
	readonly ok: true;
	/** Every change, in graphql's order. */
	readonly changes: readonly SupergraphChange[];
	/** The changes that refuse or change operations clients send today. Empty when the next supergraph can replace the previous one. */
	readonly breaking: readonly SupergraphChange[];
	/** The changes that can alter what existing operations get. */
	readonly dangerous: readonly SupergraphChange[];
	/** The changes that leave existing operations as they are. */
	readonly safe: readonly SupergraphChange[];
	readonly errors?: undefined;
}

/** A check that could not compare: one of the two SDLs is not a readable supergraph. */
export interface SupergraphCheckFailure {
	readonly ok: false;
	/** At least one error, those of the previous supergraph first. */
	readonly errors: readonly SupergraphCheckError[];
	readonly changes?: undefined;
	readonly breaking?: undefined;
	readonly dangerous?: undefined;
	readonly safe?: undefined;
}

/** What `checkSupergraph` returns. */
export type SupergraphCheckResult =
	| SupergraphCheckSuccess
	| SupergraphCheckFailure;
