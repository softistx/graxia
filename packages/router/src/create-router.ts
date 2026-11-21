import type {
	CoreContext,
	Graxia,
	GraxiaOptions,
	NeededContext,
	NoPlugins,
	RequireContext,
	RequirePluginContext,
} from '@softistx/graxia';
import type { GraphQLSchema } from 'graphql';
import { type AnyRouterOptions, createGeneration } from './generation';
import type { RouterOptions } from './options';

type PluginList = NonNullable<GraxiaOptions['plugins']>;

/** Where core records, on an instance, the CSRF header its test client sends on a GET (`csrfHeaderKey`, internal to core). */
const CSRF_HEADER = Symbol.for('graxia.csrfHeader');

/**
 * A federation router: what `createGraxia` returns, over a supergraph. Mount
 * it, serve it, test it and dispose of it like any graxia instance.
 */
export interface Router<HostCtx extends object = Record<never, never>>
	extends Graxia<HostCtx> {
	/** The public API schema of the supergraph: what clients query, without the federation machinery. */
	readonly schema: GraphQLSchema;
}

/** What the `context` factory of a router has to return: nothing the supergraph's schema asks for. */
type Needed<HostCtx, Plugins extends PluginList> = NeededContext<
	GraphQLSchema,
	HostCtx,
	Plugins
>;

/**
 * The options `createRouter` takes: {@link RouterOptions}, with every plugin's
 * required context checked against the host, the `context` factory and the
 * plugins before it, by the checks `createGraxia` runs.
 */
export type CheckedRouterOptions<
	HostCtx extends object,
	Plugins extends PluginList,
	Made extends Needed<HostCtx, Plugins>,
> = RouterOptions<HostCtx, Plugins, Made> &
	RequireContext<Needed<HostCtx, Plugins>, HostCtx> &
	RequirePluginContext<Plugins, HostCtx & CoreContext & Made>;

/**
 * Creates a federation router over a supergraph: a graxia instance whose
 * schema is the supergraph's public API and whose fields resolve by calling
 * the subgraphs over HTTP. Every other option is `createGraxia`'s and applies
 * at the router: limits, cost, CSRF, trusted documents, introspection,
 * masking, plugins, telemetry.
 *
 * - **Direct**, `createRouter({ ... })`: the host context is read from the
 *   `context` factory (`ContextInit<Host>` on its `init`).
 * - **Curried**, `createRouter<Host>()({ ... })`: the host is explicit while
 *   the plugins and the factory's result stay inferred, so every plugin's
 *   required context is still checked, as with `createGraxia<Host>()`.
 *
 * `createRouter<Host>({ ... })` (a type argument on the direct call) turns
 * inference off and skips the check: use the curried form.
 *
 * Throws a `GraxiaConfigError` when the supergraph or a subgraph option
 * cannot be used.
 *
 * @example
 * const router = createRouter({ supergraph: supergraphSdl });
 * router.serve({ port: 4000 });
 *
 * @example Curried, the host typed explicitly
 * const router = createRouter<{ db: Db }>()({ supergraph, plugins: [needsDb] });
 */
export function createRouter<HostCtx extends object = Record<never, never>>(): <
	const Plugins extends PluginList = NoPlugins,
	Made extends Needed<HostCtx, Plugins> = Needed<HostCtx, Plugins>,
>(
	options: CheckedRouterOptions<HostCtx, Plugins, Made>,
) => Router<HostCtx>;
// last on purpose: Parameters/ReturnType<typeof createRouter> read the last overload
export function createRouter<
	HostCtx extends object = Record<never, never>,
	const Plugins extends PluginList = NoPlugins,
	Made extends Needed<HostCtx, Plugins> = Needed<HostCtx, Plugins>,
>(options: CheckedRouterOptions<HostCtx, Plugins, Made>): Router<HostCtx>;
export function createRouter(options?: AnyRouterOptions<object>): unknown {
	if (options === undefined)
		return (curried: AnyRouterOptions<object>) => build(curried);
	return build(options);
}

function build<HostCtx extends object>(
	options: AnyRouterOptions<HostCtx>,
): Router<HostCtx> {
	// Read once, as core reads it for introspection and trusted documents.
	const exposeErrors = process.env['NODE_ENV'] !== 'production';
	const { graxia } = createGeneration(options, exposeErrors);
	const router: Router<HostCtx> = {
		get schema() {
			return graxia.schema;
		},
		get limits() {
			return graxia.limits;
		},
		get trustedDocuments() {
			return graxia.trustedDocuments;
		},
		get ready() {
			return graxia.ready;
		},
		get websocket() {
			return graxia.websocket;
		},
		fetch: (...args) => graxia.fetch(...args),
		execute: (args) => graxia.execute(args),
		serve: (...args) => graxia.serve(...args),
		upgrade: (...args) => graxia.upgrade(...args),
		isUpgrade: (request) => graxia.isUpgrade(request),
		dispose: (disposeOptions) => graxia.dispose(disposeOptions),
		[Symbol.asyncDispose]: () => graxia.dispose(),
	};
	// `createTestClient(router)` reads it as it would on the instance itself.
	Object.defineProperty(router, CSRF_HEADER, {
		get: () => (graxia as { [CSRF_HEADER]?: string })[CSRF_HEADER],
	});
	return router;
}
