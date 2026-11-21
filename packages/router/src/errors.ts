import { exposedError } from '@softistx/graxia';
import type { GraphQLFormattedError } from 'graphql';

/** The error codes of `@softistx/graxia-router`: why a call to a subgraph failed. */
export const ROUTER_ERROR_CODES = [
	'SUBGRAPH_UNAVAILABLE',
	'SUBGRAPH_TIMEOUT',
	'SUBGRAPH_BAD_RESPONSE',
] as const;

/** A code only `@softistx/graxia-router` emits. */
export type RouterErrorCode = (typeof ROUTER_ERROR_CODES)[number];

declare module '@softistx/graxia' {
	interface GraxiaErrorCodes {
		/** Emitted by @softistx/graxia-router: the subgraph could not be reached, or its proxy answered 502, 503 or 504 without a GraphQL body. */
		SUBGRAPH_UNAVAILABLE: true;
		/** Emitted by @softistx/graxia-router: the subgraph did not answer within its timeout. */
		SUBGRAPH_TIMEOUT: true;
		/** Emitted by @softistx/graxia-router: the subgraph answered something that is not a GraphQL response. */
		SUBGRAPH_BAD_RESPONSE: true;
	}
}

const FIXES: Record<RouterErrorCode, string> = {
	SUBGRAPH_UNAVAILABLE:
		'Check that the subgraph is running and that its url in the supergraph (or in the subgraphs option) is reachable from the router.',
	SUBGRAPH_TIMEOUT:
		'Make the subgraph answer faster, or raise subgraphTimeoutMs (or the timeoutMs of this subgraph) in createRouter.',
	SUBGRAPH_BAD_RESPONSE:
		'Check that the url points at the GraphQL endpoint of the subgraph and that it answers JSON with data or errors.',
};

/**
 * A failed call to a subgraph, as the router sees it. In production it is what
 * the subgraph field throws: a plain `Error`, so core masks it and hands it to
 * `onUnexpected`, where `code`, `subgraph` and `status` say what happened.
 */
export class SubgraphError extends Error {
	/** Why the call failed. */
	readonly code: RouterErrorCode;
	/** The name of the subgraph, as composed in the supergraph. */
	readonly subgraph: string;
	/** The HTTP status the subgraph answered, when it answered. */
	readonly status: number | undefined;

	constructor(
		code: RouterErrorCode,
		subgraph: string,
		message: string,
		options: ErrorOptions & { status?: number } = {},
	) {
		super(message, options);
		this.name = 'SubgraphError';
		this.code = code;
		this.subgraph = subgraph;
		this.status = options.status;
	}
}

/**
 * What a subgraph field throws for a failed call. Outside production the
 * client reads it (`extensions.code`, `extensions.subgraph`, `extensions.fix`);
 * in production the failure itself is thrown, and core masks it like any
 * unexpected error.
 */
export function toThrown(error: SubgraphError, exposed: boolean): Error {
	if (!exposed) return error;
	const extensions: Record<string, unknown> = { subgraph: error.subgraph };
	if (error.status !== undefined) extensions['status'] = error.status;
	return exposedError(error.code, error.message, {
		fix: FIXES[error.code],
		extensions,
	});
}

/** An error a subgraph returned, with `extensions.subgraph` naming where it came from. */
export function tagSubgraph(
	error: GraphQLFormattedError,
	subgraph: string,
): GraphQLFormattedError {
	return { ...error, extensions: { ...error.extensions, subgraph } };
}
