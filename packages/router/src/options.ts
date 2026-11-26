import type { GraxiaOptions, NoPlugins } from '@softistx/graxia';
import type {
	SubgraphKey,
	SubgraphKeySet,
} from '@softistx/graxia-federation/token';
import type { GraphQLSchema } from 'graphql';
import type { SubscriptionTransport } from './executor/upstream';
import type { HealthOptions } from './health';
import { MAX_TIMER_MS } from './internal';
import type { PlanCacheOptions } from './plan/options';
import type { PropagateOptions } from './security/propagate';
import type { SigningOptions } from './security/sign';
import type { SubgraphEntry } from './subgraphs';
import type { ReloadOptions, SupergraphSource } from './supergraph/source';

/** The plugin list type core's options take. */
type PluginList = NonNullable<GraxiaOptions['plugins']>;

/** The timeout of a subgraph call when no option sets one: 30 seconds. */
export const DEFAULT_SUBGRAPH_TIMEOUT_MS = 30_000;

/** The largest body the router reads from one subgraph response when no option sets one: 10 MiB. */
export const DEFAULT_SUBGRAPH_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

/** The longest timeout a subgraph call can have: what a timer holds, about 24.8 days. */
export const MAX_SUBGRAPH_TIMEOUT_MS = MAX_TIMER_MS;

/**
 * Which of the errors a subgraph returns reach the client.
 *
 * - `coded`: only an error whose `extensions.code` is set and is not
 *   `INTERNAL_SERVER_ERROR`, reduced to `message`, `path`, `extensions.code`
 *   and `extensions.fix`. Every other error is masked like any unexpected
 *   error and reported to `onUnexpected` as a `SubgraphError`. (An error the
 *   query planner raised is never a subgraph's: it is `SUBGRAPH_PLAN_FAILED`,
 *   reported as a `PlanFailedError`, whatever this says.)
 * - `verbatim`: every error as the subgraph sent it, its message and all its
 *   extensions included.
 */
export type ForwardSubgraphErrors = 'coded' | 'verbatim';

/** What the router changes about one subgraph it calls over HTTP. */
export interface SubgraphOverride {
	/** Replaces the url the supergraph gives this subgraph (another environment, a local port). */
	url?: string;
	/** The timeout of one call to this subgraph, in milliseconds; `subgraphTimeoutMs` by default. */
	timeoutMs?: number;
	/**
	 * The most bytes the router reads from one response of this subgraph: a whole
	 * number of bytes, at least 1; {@link DEFAULT_SUBGRAPH_MAX_RESPONSE_BYTES}
	 * (10 MiB) by default. A larger body fails the call with `SUBGRAPH_BAD_RESPONSE`.
	 */
	maxResponseBytes?: number;
	/**
	 * How a subscription reaches this subgraph: `sse` (server-sent events, the
	 * default) or `ws` (graphql-transport-ws, one socket per subscription).
	 * `timeoutMs` covers opening it, not its life.
	 */
	subscriptions?: SubscriptionTransport;
}

/** Where the router's supergraph comes from: its SDL, or the subgraphs it composes at start. */
export type RouterSource =
	| {
			/**
			 * The supergraph SDL: the output of `composeSupergraph` from
			 * `@softistx/graxia-federation/compose`, or of any Federation 2 composition.
			 * It names each subgraph and its url. Given as a string it is served
			 * for the life of the router; `{ file }` and `{ url }` read it at start
			 * and again when it changes (hot reload): the router then starts like
			 * one that composes its subgraphs, and `router.ready` resolves once the
			 * supergraph is served or rejects with why it could not be read.
			 */
			supergraph: SupergraphSource;
			/**
			 * Per-subgraph changes, keyed by the subgraph's name as composed: another
			 * url or timeout, or the app that serves it in this process. A name the
			 * supergraph does not have is a `GraxiaConfigError`.
			 */
			subgraphs?: Readonly<Record<string, SubgraphEntry>>;
	  }
	| {
			supergraph?: undefined;
			/**
			 * The subgraphs, by name, when the router composes the supergraph itself
			 * at start: an app of this process (`app`, or `{ app, path, serverContext }`),
			 * a url (`{ url, sdl? }`), or a mix. Each SDL is the `sdl` given, or read
			 * from the subgraph with a signed `{ _service { sdl } }`. `router.ready`
			 * resolves once the supergraph is served and rejects with the composition
			 * errors. Needs `@theguild/federation-composition`.
			 */
			subgraphs: Readonly<Record<string, SubgraphEntry>>;
	  };

/** What only the router reads, whatever its supergraph comes from. */
export interface RouterSharedOptions {
	/** How a supergraph that a reload replaces is retired: `drainMs`, 30 000 by default. */
	reload?: ReloadOptions;
	/**
	 * The key the router signs its calls to the subgraphs with: `{ kid, secret }`,
	 * or a key set whose `current` signs. Each call then carries the
	 * `x-graxia-subgraph-token` header a subgraph checks with `subgraphAuth`,
	 * the `{ _service { sdl } }` read at start included. Without it no call is signed.
	 * Each token has a nonce of its own, so a subgraph with a `nonces` cache
	 * accepts it once, and the router sets it after the `onSubgraphRequest` hook
	 * of every plugin. Of a key set only `current` signs: `previous` is what
	 * the subgraphs still accept during a rotation.
	 */
	keys?: SubgraphKey | SubgraphKeySet;
	/** How the calls are signed: `ttlSeconds`, the life of a token (30 by default). Needs `keys`. */
	signing?: SigningOptions;
	/**
	 * The headers that cross the router, by name. By default none does: no
	 * header of the client reaches a subgraph, and no header of a subgraph
	 * reaches the client. `headers` are forwarded to every subgraph,
	 * `responseHeaders` come back from every subgraph, `perSubgraph` adds to
	 * both for one subgraph. Hop-by-hop headers, the client's `x-request-id`
	 * (each call carries the router's own) and `x-graxia-subgraph-token` cannot
	 * be named: a `GraxiaConfigError`.
	 */
	propagate?: PropagateOptions;
	/**
	 * The plan cache: what the router remembers of the plan of each document,
	 * shared through a `KeyValueCache` when `store` is given, and the warm-up
	 * that plans the hottest documents again after a cold start and a swap.
	 * On by default, in memory; `false` turns it off. See the plan cache guide.
	 */
	planCache?: false | PlanCacheOptions;
	/**
	 * Add `extensions.queryPlan` (the subgraph per field, the fetch order and
	 * the durations of the calls) to the result of a request that sends
	 * `x-graxia-explain: 1`. Off by default, and added only on an unmasked router
	 * (`maskErrors: false`) and with the header; `graxia-router dev` turns it
	 * on and unmasks. Streamed results (`@defer`, `@stream`) get none. See the dev guide.
	 */
	explain?: boolean;
	/**
	 * The liveness and readiness probes of `router.serve`: `/healthz` answers
	 * `200` while the process is up, `/readyz` answers `200` while a supergraph
	 * is loaded and serving and `503` before the first one and while the router
	 * is disposed of. Off by default; `true` or an object turns them on. With
	 * them on, `serve` may be called before `ready`: the server listens at
	 * once, answers `503` to every request but the probes until the supergraph
	 * is served, then serves it. `router.fetch` does not answer them.
	 */
	health?: boolean | HealthOptions;
	/**
	 * How long one call to a subgraph may take, body included, before it fails
	 * with `SUBGRAPH_TIMEOUT`: a whole number of milliseconds from 1 to
	 * {@link MAX_SUBGRAPH_TIMEOUT_MS}; {@link DEFAULT_SUBGRAPH_TIMEOUT_MS} by default.
	 */
	subgraphTimeoutMs?: number;
	/**
	 * The most bytes the router reads from one response of a subgraph that sets
	 * no `maxResponseBytes` of its own: a whole number of bytes, at least 1;
	 * {@link DEFAULT_SUBGRAPH_MAX_RESPONSE_BYTES} (10 MiB) by default.
	 */
	subgraphMaxResponseBytes?: number;
	/**
	 * Which errors returned by a subgraph reach the client: `coded` by default,
	 * `verbatim` only when core's `maskErrors` is `false` (an unmasked router).
	 * Core masks unless `maskErrors` is `false`, whatever `NODE_ENV` says.
	 *
	 * `verbatim` on a masked router trusts every subgraph to mask its own errors: a
	 * subgraph that does not (another server, masking switched off) then shows
	 * its messages, stack traces and whatever its extensions hold to every
	 * client of the router.
	 */
	forwardSubgraphErrors?: ForwardSubgraphErrors;
}

/** What only the router reads; everything else in {@link RouterOptions} is core's. */
export type RouterOwnOptions = RouterSharedOptions & RouterSource;

/**
 * The options of `createRouter`: every option of `createGraxia` except
 * `schema` (the router builds it from the supergraph) and `internalPlugins`
 * (the router's own plugins take it), passed to core unchanged, plus the
 * router's own. The type parameters are inferred by
 * `createRouter`, as `createGraxia` infers its own.
 */
export type RouterOptions<
	HostCtx extends object = Record<never, never>,
	Plugins extends PluginList = NoPlugins,
	Made extends object = object,
> = Omit<
	GraxiaOptions<HostCtx, GraphQLSchema, Plugins, Made>,
	'schema' | 'internalPlugins'
> &
	RouterOwnOptions;
