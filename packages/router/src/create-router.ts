import type { Graxia, NoPlugins } from '@softistx/graxia';
import { disposeHooks, ON_DISPOSE } from './dispose-hooks';
import { EXPOSES_ERRORS } from './expose-errors';
import type { AnyRouterOptions } from './generation';
import type {
	CheckedRouterOptions,
	Needed,
	PluginList,
	Router,
} from './router-types';
import { type Start, startRouter, thenDisposePlugins } from './start';
import { notStartedError, report } from './start-report';
import { ACTIVE_GENERATION, type Active } from './supergraph/active';
import type { Swap } from './supergraph/swap';
import { whileLoading } from './while-loading';

export type { CheckedRouterOptions, Router } from './router-types';

/** Where core records, on an instance, the CSRF header its test client sends on a GET (`csrfHeaderKey`, internal to core). */
const CSRF_HEADER = Symbol.for('graxia.csrfHeader');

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
 * Throws a `GraxiaConfigError` when the supergraph, a subgraph option or
 * one of the `createGraxia` options it forwards (`path`, `limits`,
 * `plugins`, …) cannot be used, whether the supergraph is given or composed:
 * the latter are checked at once with `checkGraxiaOptions`, not left to
 * reject `ready`.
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

/** The instance behind a started router, for a member that cannot wait for it. */
function instanceOf<HostCtx extends object>(
	start: Start<HostCtx>,
	member: string,
): Graxia<HostCtx> {
	if (start.active) return start.active.graxia;
	throw notStartedError(start.failure, member);
}

function build<HostCtx extends object>(
	options: AnyRouterOptions<HostCtx>,
): Router<HostCtx> {
	// Follows core's `maskErrors` (masked unless it is `false`, whatever `NODE_ENV` says), so a router
	// exposes subgraph errors only where core exposes its own.
	const exposeErrors = options.maskErrors === false;
	const start = startRouter(options, exposeErrors);
	const hooks = disposeHooks((error) =>
		report(options.onUnexpected, error, 'could not stop what was built on it'),
	);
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
			instanceOf(start, 'websocket');
			return start.swap.websocket;
		},
		get supergraph() {
			instanceOf(start, 'supergraph');
			return (start.swap.active as Active<HostCtx>).generation.info;
		},
		reload: () => start.swap.reload(),
		explain(input) {
			instanceOf(start, 'explain');
			const { generation } = start.swap.active as Active<HostCtx>;
			return start.plan.explain(
				generation,
				typeof input === 'string' || !('document' in input)
					? { document: input }
					: input,
			);
		},
		...whileLoading(start),
		serve: (...args) => {
			// With `health` on, a server may listen before the supergraph is served.
			if (!options.health) instanceOf(start, 'serve');
			// The cast: `routes` is typed by its paths for the caller; the swap checks and forwards it as a plain record.
			return start.swap.serve(
				...(args as unknown as Parameters<Swap<HostCtx>['serve']>),
			);
		},
		upgrade: (...args) => {
			instanceOf(start, 'upgrade');
			return start.swap.upgrade(...args);
		},
		isUpgrade: (request) => instanceOf(start, 'isUpgrade').isUpgrade(request),
		dispose: (disposeOptions) => disposeRouter(start, hooks, disposeOptions),
		[Symbol.asyncDispose]: () => router.dispose(),
	};
	// `createTestClient(router)` reads it as it would on the instance itself.
	Object.defineProperty(router, CSRF_HEADER, {
		get: () =>
			(start.active?.graxia as { [CSRF_HEADER]?: string } | undefined)?.[
				CSRF_HEADER
			],
	});
	// `routerMcp` words its 503 body by it: the cause stays out of a masked router's answer.
	Object.defineProperty(router, EXPOSES_ERRORS, { value: exposeErrors });
	// `routerMcp` registers its teardown here, to run with `dispose()`.
	Object.defineProperty(router, ON_DISPOSE, { value: hooks.add });
	// `routerMcp` binds its tools to the generation they were built for.
	Object.defineProperty(router, ACTIVE_GENERATION, {
		get: () => start.swap.active,
	});
	return router;
}

/** The router's own close: the active instance, or the composition still under way. */
function closeRouter<HostCtx extends object>(
	start: Start<HostCtx>,
	disposeOptions: Parameters<Router<HostCtx>['dispose']>[0],
): Promise<void> {
	if (start.active) {
		return thenDisposePlugins(start, start.swap.close(disposeOptions));
	}
	// Still composing: the SDL reads are given up, not waited for.
	start.cancel();
	return thenDisposePlugins(
		start,
		start.loaded.then(
			() => start.swap.close(disposeOptions),
			() => start.swap.close(disposeOptions),
		),
	);
}

/** `dispose()`: what was built on the router (`routerMcp`) stops before the router closes; the first error is thrown, the hooks' before the router's. */
async function disposeRouter<HostCtx extends object>(
	start: Start<HostCtx>,
	hooks: ReturnType<typeof disposeHooks>,
	disposeOptions: Parameters<Router<HostCtx>['dispose']>[0],
): Promise<void> {
	let hookError: unknown;
	let hookFailed = false;
	try {
		await hooks.run();
	} catch (thrown) {
		hookError = thrown;
		hookFailed = true;
	}
	try {
		await closeRouter(start, disposeOptions);
	} catch (thrown) {
		throw hookFailed ? hookError : thrown;
	}
	if (hookFailed) throw hookError;
}
