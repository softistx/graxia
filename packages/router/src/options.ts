import type { GraxiaOptions, NoPlugins } from '@softistx/graxia';
import type { GraphQLSchema } from 'graphql';

/** The plugin list type core's options take. */
type PluginList = NonNullable<GraxiaOptions['plugins']>;

/** The timeout of a subgraph call when no option sets one: 30 seconds. */
export const DEFAULT_SUBGRAPH_TIMEOUT_MS = 30_000;

/** The longest timeout a subgraph call can have: what a timer holds, about 24.8 days. */
export const MAX_SUBGRAPH_TIMEOUT_MS = 2_147_483_647;

/**
 * Which of the errors a subgraph returns reach the client.
 *
 * - `coded`: only an error whose `extensions.code` is set and is not
 *   `INTERNAL_SERVER_ERROR`, reduced to `message`, `path`, `extensions.code`
 *   and `extensions.fix`. Every other error is masked like any unexpected
 *   error and reported to `onUnexpected` as a `SubgraphError`.
 * - `verbatim`: every error as the subgraph sent it, its message and all its
 *   extensions included.
 */
export type ForwardSubgraphErrors = 'coded' | 'verbatim';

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
	 * with `SUBGRAPH_TIMEOUT`: a whole number of milliseconds from 1 to
	 * {@link MAX_SUBGRAPH_TIMEOUT_MS}; {@link DEFAULT_SUBGRAPH_TIMEOUT_MS} by default.
	 */
	subgraphTimeoutMs?: number;
	/**
	 * Which errors returned by a subgraph reach the client: `coded` by default
	 * with `NODE_ENV=production`, `verbatim` otherwise.
	 *
	 * `verbatim` in production trusts every subgraph to mask its own errors: a
	 * subgraph that does not (another server, masking switched off) then shows
	 * its messages, stack traces and whatever its extensions hold to every
	 * client of the router.
	 */
	forwardSubgraphErrors?: ForwardSubgraphErrors;
}

/**
 * The options of `createRouter`: every option of `createGraxia` except
 * `schema` (the router builds it from the supergraph), passed to core
 * unchanged, plus the router's own. The type parameters are inferred by
 * `createRouter`, as `createGraxia` infers its own.
 */
export type RouterOptions<
	HostCtx extends object = Record<never, never>,
	Plugins extends PluginList = NoPlugins,
	Made extends object = object,
> = Omit<GraxiaOptions<HostCtx, GraphQLSchema, Plugins, Made>, 'schema'> &
	RouterOwnOptions;
