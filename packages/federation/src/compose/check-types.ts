import type { SchemaChange } from 'graphql';
import type { ApiSchemaError } from './types';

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
