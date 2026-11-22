import {
	type CoreContext,
	type Graxia,
	GraxiaConfigError,
	GraxiaExecuteError,
	type GraxiaOptions,
	type NeededContext,
	type NoPlugins,
	type RequireContext,
	type RequirePluginContext,
} from '@softistx/graxia';
import type { GraphQLSchema } from 'graphql';
import type { AnyRouterOptions } from './generation';
import type { RouterOptions } from './options';
import { type Start, startRouter } from './start';
import type { CheckSubgraphs } from './subgraphs';

type PluginList = NonNullable<GraxiaOptions['plugins']>;

/** Where core records, on an instance, the CSRF header its test client sends on a GET (`csrfHeaderKey`, internal to core). */
const CSRF_HEADER = Symbol.for('graxia.csrfHeader');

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

/**
 * Creates a federation router over a supergraph: a graxia instance whose
 * schema is the supergraph's public API and whose fields resolve by calling
 * the subgraphs, over HTTP or in this process. Every other option is `createGraxia`'s and applies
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
 * Without `supergraph`, the router composes one from `subgraphs` (apps of
 * this process, urls, or a mix): it returns at once, and `ready` resolves
 * when the supergraph is served, or rejects with a `GraxiaConfigError` that
 * holds the composition errors. Until then `fetch` and `execute` wait, and
 * the members that cannot wait (`schema`, `serve`, …) throw.
 *
 * Throws a `GraxiaConfigError` when the supergraph or a subgraph option
 * cannot be used.
 *
 * @example
 * const router = createRouter({ supergraph: supergraphSdl });
 * router.serve({ port: 4000 });
 *
 * @example Subgraphs of this process, composed at start
 * const router = createRouter({ subgraphs: { users, reviews } });
 * await router.ready;
 *
 * @example Curried, the host typed explicitly
 * const router = createRouter<{ db: Db }>()({ supergraph, plugins: [needsDb] });
 */
export function createRouter<HostCtx extends object = Record<never, never>>(): <
	const Plugins extends PluginList = NoPlugins,
	Made extends Needed<HostCtx, Plugins> = Needed<HostCtx, Plugins>,
	Subgraphs = unknown,
>(
	options: CheckedRouterOptions<HostCtx, Plugins, Made, Subgraphs>,
) => Router<HostCtx>;
// last on purpose: Parameters/ReturnType<typeof createRouter> read the last overload
export function createRouter<
	HostCtx extends object = Record<never, never>,
	const Plugins extends PluginList = NoPlugins,
	Made extends Needed<HostCtx, Plugins> = Needed<HostCtx, Plugins>,
	Subgraphs = unknown,
>(
	options: CheckedRouterOptions<HostCtx, Plugins, Made, Subgraphs>,
): Router<HostCtx>;
export function createRouter(options?: AnyRouterOptions<object>): unknown {
	if (options === undefined)
		return (curried: AnyRouterOptions<object>) => build(curried);
	return build(options);
}

/** What a client reads when the router could not compose its subgraphs: nothing about the cause. */
function notStarted(): Response {
	return Response.json(
		{
			errors: [
				{
					message: 'Unexpected error.',
					extensions: { code: 'INTERNAL_SERVER_ERROR' },
				},
			],
		},
		{ status: 500 },
	);
}

/**
 * What a request gets from a router disposed while it was composing: what a
 * disposed instance answers (core's `shuttingDown`, internal to core).
 */
function shuttingDown(): Response {
	const body = JSON.stringify({
		errors: [
			{
				message: 'Server is shutting down.',
				extensions: {
					code: 'SHUTTING_DOWN',
					fix: 'Retry the request in a few seconds, once the server is back.',
				},
			},
		],
	});
	// No `x-request-id`: there is no instance to give the request one.
	return new Response(body, {
		status: 503,
		headers: {
			connection: 'close',
			'content-length': String(Buffer.byteLength(body)),
			'content-type': 'application/json; charset=utf-8',
		},
	});
}

/** The instance behind a started router, for a member that cannot wait for it. */
function instanceOf<HostCtx extends object>(
	start: Start<HostCtx>,
	member: string,
): Graxia<HostCtx> {
	if (start.graxia) return start.graxia;
	if (start.failure !== undefined) throw start.failure;
	throw new GraxiaConfigError(
		`The router has not composed its subgraphs yet: await router.ready before using router.${member}.`,
	);
}

/**
 * The router's `dispose`: once the instance has drained and disposed of the
 * router's own plugins, the host's plugins are disposed of, whatever the
 * instance's `dispose` threw; the first error is rethrown.
 */
async function thenDisposePlugins(
	start: Start<object>,
	drained: Promise<void>,
): Promise<void> {
	let error: unknown;
	let failed = false;
	try {
		await drained;
	} catch (thrown) {
		error = thrown;
		failed = true;
	}
	try {
		await start.disposePlugins();
	} catch (thrown) {
		if (!failed) error = thrown;
		failed = true;
	}
	if (failed) throw error;
}

function build<HostCtx extends object>(
	options: AnyRouterOptions<HostCtx>,
): Router<HostCtx> {
	// Read once, as core reads it for introspection and trusted documents.
	const exposeErrors = process.env['NODE_ENV'] !== 'production';
	const start = startRouter(options, exposeErrors);
	const router: Router<HostCtx> = {
		get schema() {
			return instanceOf(start, 'schema').schema;
		},
		get limits() {
			return instanceOf(start, 'limits').limits;
		},
		get trustedDocuments() {
			return instanceOf(start, 'trustedDocuments').trustedDocuments;
		},
		get ready() {
			return start.ready;
		},
		get websocket() {
			return instanceOf(start, 'websocket').websocket;
		},
		// Requests wait for the composition, as core's wait for `ready`.
		fetch: (...args) =>
			start.graxia?.fetch(...args) ??
			start.loaded.then(
				(graxia) => graxia.fetch(...args),
				() => (start.cancelled ? shuttingDown() : notStarted()),
			),
		execute: (args) =>
			start.graxia?.execute(args) ??
			start.loaded.then(
				(graxia) => graxia.execute(args),
				(failure: unknown) => {
					if (!start.cancelled) throw failure;
					throw new GraxiaExecuteError(
						'Server is shutting down.',
						shuttingDown(),
						{ cause: failure },
					);
				},
			),
		serve: (...args) => instanceOf(start, 'serve').serve(...args),
		upgrade: (...args) => instanceOf(start, 'upgrade').upgrade(...args),
		isUpgrade: (request) => instanceOf(start, 'isUpgrade').isUpgrade(request),
		dispose: (disposeOptions) => {
			if (start.graxia) {
				return thenDisposePlugins(start, start.graxia.dispose(disposeOptions));
			}
			// Still composing: the SDL reads are given up, not waited for.
			start.cancel();
			return thenDisposePlugins(
				start,
				start.loaded.then(
					(graxia) => graxia.dispose(disposeOptions),
					() => {},
				),
			);
		},
		[Symbol.asyncDispose]: () => router.dispose(),
	};
	// `createTestClient(router)` reads it as it would on the instance itself.
	Object.defineProperty(router, CSRF_HEADER, {
		get: () =>
			(start.graxia as { [CSRF_HEADER]?: string } | undefined)?.[CSRF_HEADER],
	});
	return router;
}
