import type { GraxiaOptions } from '@softistx/graxia';

/** The timeout of a subgraph call when no option sets one: 30 seconds. */
export const DEFAULT_SUBGRAPH_TIMEOUT_MS = 30_000;

/** What the router changes about one subgraph of the supergraph. */
export interface SubgraphOverride {
	/** Replaces the url the supergraph gives this subgraph (another environment, a local port). */
	url?: string;
	/** The timeout of one call to this subgraph, in milliseconds; `subgraphTimeoutMs` by default. */
	timeoutMs?: number;
}

/** What only the router reads; everything else in {@link RouterOptions} is core's. */
export interface RouterOwnOptions {
	/**
	 * The supergraph SDL: the output of `composeSupergraph` from
	 * `@softistx/graxia-federation/compose`, or of any Federation 2 composition.
	 * It names each subgraph and its url.
	 */
	supergraph: string;
	/**
	 * Per-subgraph changes, keyed by the subgraph's name as composed. A name
	 * the supergraph does not have is a `GraxiaConfigError`.
	 */
	subgraphs?: Readonly<Record<string, SubgraphOverride>>;
	/**
	 * How long one call to a subgraph may take, body included, before it fails
	 * with `SUBGRAPH_TIMEOUT`; {@link DEFAULT_SUBGRAPH_TIMEOUT_MS} by default.
	 */
	subgraphTimeoutMs?: number;
}

/**
 * The options of `createRouter`: every option of `createGraxia` except
 * `schema` (the router builds it from the supergraph), passed to core
 * unchanged, plus the router's own.
 */
export type RouterOptions<HostCtx extends object = Record<never, never>> = Omit<
	GraxiaOptions<HostCtx>,
	'schema'
> &
	RouterOwnOptions;
