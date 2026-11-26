import { exposedError } from '@softistx/graxia';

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
		/** Emitted by @softistx/graxia-router: `@stream` on a root field, which no subgraph serves through the router (400). */
		STREAM_ON_ROOT_FIELD_NOT_SUPPORTED: true;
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
 * A failure of a subgraph, as the router sees it: a call that failed (one of
 * the {@link ROUTER_ERROR_CODES}), or an error the subgraph returned that the
 * router does not forward (`INTERNAL_SERVER_ERROR`, the returned error in
 * `cause`). When it is masked it is what the field throws: a plain `Error`,
 * so core masks it and hands it to `onUnexpected`, where `code`, `subgraph`
 * and `status` say what happened.
 */
export class SubgraphError extends Error {
	/** Why the call failed, or `INTERNAL_SERVER_ERROR` for a returned error that is not forwarded. */
	readonly code: RouterErrorCode | 'INTERNAL_SERVER_ERROR';
	/** The name of the subgraph, as composed in the supergraph. */
	readonly subgraph: string;
	/** The HTTP status the subgraph answered, when it answered. */
	readonly status: number | undefined;
	/** What to do about it, when the code's general advice does not fit. */
	readonly fix: string | undefined;

	constructor(
		code: RouterErrorCode | 'INTERNAL_SERVER_ERROR',
		subgraph: string,
		message: string,
		options: ErrorOptions & { status?: number; fix?: string } = {},
	) {
		super(message, options);
		this.name = 'SubgraphError';
		this.code = code;
		this.subgraph = subgraph;
		this.status = options.status;
		this.fix = options.fix;
	}
}

/**
 * What a subgraph field throws for a failed call. On an unmasked router
 * (`maskErrors: false`) the client reads it (`extensions.code`,
 * `extensions.subgraph`, `extensions.fix`); on a masked one the failure itself
 * is thrown, and core masks it like any unexpected error.
 */
export function toThrown(error: SubgraphError, exposed: boolean): Error {
	if (!exposed || error.code === 'INTERNAL_SERVER_ERROR') return error;
	const extensions: Record<string, unknown> = { subgraph: error.subgraph };
	if (error.status !== undefined) extensions['status'] = error.status;
	return exposedError(error.code, error.message, {
		fix: error.fix ?? FIXES[error.code],
		extensions,
	});
}
