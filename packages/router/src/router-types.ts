import type {
	CoreContext,
	Graxia,
	GraxiaOptions,
	GraxiaServeOptions,
	GraxiaSocketData,
	NeededContext,
	OptionsArg,
	RequireContext,
	RequirePluginContext,
} from '@softistx/graxia';
import type { DocumentNode, GraphQLSchema } from 'graphql';
import type { RouterOptions } from './options';
import type { ExplainInput } from './plan/explain';
import type { PlanRecord } from './plan/record';
import type { SupergraphInfo } from './plugins/types';
import type { ServeRoutes } from './serve-routes';
import type { CheckSubgraphs } from './subgraphs';
import type { ReloadResult } from './supergraph/swap';

/** The options of `router.serve`: core's, and `routes` for the paths the router does not own. */
export type RouterServeOptions<R extends string = string> =
	GraxiaServeOptions & {
		/**
		 * Extra routes mounted on the router's own port, such as `/mcp`: Bun's
		 * `routes` (a handler, a method map, a `Response`). The socket upgrade of
		 * `/graphql` stays, and so do the health probes. A route on a path of the
		 * router (its `path`, its probes) or a wildcard that covers one is refused
		 * with a `GraxiaConfigError`.
		 */
		routes?: ServeRoutes<R>;
	};

export type PluginList = NonNullable<GraxiaOptions['plugins']>;

/**
 * A federation router: what `createGraxia` returns, over a supergraph. Mount
 * it, serve it, test it and dispose of it like any graxia instance.
 */
export interface Router<HostCtx extends object = Record<never, never>>
	extends Graxia<HostCtx> {
	/**
	 * The public API schema of the supergraph: what clients query, without the
	 * federation machinery. A router that composes its subgraphs at start has
	 * it once `ready` resolved; reading it before throws a `GraxiaConfigError`.
	 */
	readonly schema: GraphQLSchema;
	/**
	 * The supergraph that serves now: its id (the SHA-256 of the SDL), SDL,
	 * public schema and subgraphs. It changes when a reload swaps in a new
	 * one. Before `ready` it throws a `GraxiaConfigError`, as `schema` does.
	 */
	readonly supergraph: SupergraphInfo;
	/**
	 * Reads the supergraph source again (the file or the url) and, when its SDL
	 * is not the one served, builds the next generation, awaits it and swaps
	 * it in: requests that started on the old supergraph finish on it, and it
	 * is disposed of after `reload.drainMs`. Resolves when the swap is done.
	 * Rejects, the old supergraph still serving, when the source cannot be
	 * read or its SDL cannot be served; rejects with a `GraxiaConfigError`
	 * when the supergraph is not a `{ file }` or a `{ url }`.
	 */
	reload(): Promise<ReloadResult>;
	/**
	 * Starts `Bun.serve` on the router: `/graphql` (HTTP, SSE and
	 * `graphql-transport-ws`), the `health` probes, and the `routes` the host
	 * adds, such as `/mcp` from `routerMcp`, on one port.
	 */
	serve<R extends string = string>(
		...options: OptionsArg<HostCtx, RouterServeOptions<R>>
	): Bun.Server<GraxiaSocketData>;
	/**
	 * The plan of a query or a mutation, without fetching anything: the steps
	 * the router takes, which subgraph answers each and in what order. The
	 * answers of the subgraphs are stand-ins, so conditional parts (`@include`,
	 * `@skip`) plan with the variables given, or with `false`. Reads the plan
	 * cache when no variables are given. Rejects with a `GraxiaConfigError`
	 * for a document that is invalid against the supergraph, has several
	 * operations and no `operationName`, or is a subscription.
	 */
	explain(input: string | DocumentNode | ExplainInput): Promise<PlanRecord>;
}

/** What the `context` factory of a router has to return: nothing the supergraph's schema asks for. */
export type Needed<HostCtx, Plugins extends PluginList> = NeededContext<
	GraphQLSchema,
	HostCtx,
	Plugins
>;

/**
 * The options `createRouter` takes: {@link RouterOptions}, with every plugin's
 * required context checked against the host, the `context` factory and the
 * plugins before it, by the checks `createGraxia` runs, and the host context
 * of every in-process subgraph checked against its app.
 */
export type CheckedRouterOptions<
	HostCtx extends object,
	Plugins extends PluginList,
	Made extends Needed<HostCtx, Plugins>,
	Subgraphs = unknown,
> = RouterOptions<HostCtx, Plugins, Made> &
	RequireContext<Needed<HostCtx, Plugins>, HostCtx> &
	RequirePluginContext<Plugins, HostCtx & CoreContext & Made> & {
		subgraphs?: Subgraphs & CheckSubgraphs<Subgraphs>;
	};
