import { onRouterDispose } from '../dispose-hooks';
import type { Router } from '../router-types';
import type { RouterMcpError } from './errors';
import {
	DEFAULT_MCP_DRAIN_MS,
	type RouterMcp,
	type RouterMcpOptions,
} from './options';
import { type McpState, reporterOf, stopAll, sync } from './state';

/** The answer of an endpoint that has no tools to serve: 503, with the code and the `fix` of the failure when there is one. */
function unavailable(error: RouterMcpError | undefined): Response {
	return Response.json(
		{
			jsonrpc: '2.0',
			error: {
				code: -32000,
				message:
					error?.message ??
					'The MCP server has no tools yet: the router is not serving a supergraph.',
				data: {
					...(error ? { code: error.code } : {}),
					fix:
						error?.fix ??
						'Retry once the router is ready; check the router logs if it keeps failing.',
				},
			},
			id: null,
		},
		{ status: 503 },
	);
}

/**
 * Serves the tools of the supergraph the router serves, and follows it: the
 * tools are rebuilt (never patched) the first time a request, `ready` or
 * `refresh()` finds another supergraph, and the tools of the old one finish
 * their requests for `drainMs`. Each tool runs on the generation it was built
 * for, counted in its drain. A supergraph that cannot be served as tools
 * closes the endpoint with a 503 until `refresh()` or the next supergraph
 * (see {@link RouterMcpError}).
 *
 * A call runs through the plan, the subgraphs, the plugins, the context and
 * the auth of an HTTP request. Mount `mcp.fetch` like `createMcp`'s.
 *
 * @example
 * const router = createRouter({ supergraph: { file: 'supergraph.graphql' } });
 * const mcp = routerMcp(router, { name: 'catalogue', operations: { documents } });
 * Bun.serve({ routes: { '/mcp': (req, server) => mcp.fetch(req, { server }) }, fetch: router.fetch });
 */
export function routerMcp<HostCtx extends object>(
	router: Router<HostCtx>,
	options: RouterMcpOptions<HostCtx>,
): RouterMcp<HostCtx> {
	const state: McpState<HostCtx> = {
		router,
		options,
		drainMs: options.drainMs ?? DEFAULT_MCP_DRAIN_MS,
		report: reporterOf(options.onError),
		retiring: new Map(),
		current: undefined,
		servedId: undefined,
		failedId: undefined,
		error: undefined,
		disposed: false,
	};
	state.unregister = onRouterDispose(router, () => stopAll(state));
	const ready = router.ready.then(() => {
		sync(state);
		if (!state.current) throw state.error;
	});
	ready.catch(() => {});

	return {
		ready,
		get supergraphId() {
			return state.current?.id;
		},
		get metadataPath() {
			return state.current?.mcp.metadataPath;
		},
		metadata(request) {
			sync(state);
			return state.current?.mcp.metadata(request) ?? unavailable(state.error);
		},
		async fetch(request, ...serverContext) {
			if (state.disposed) return unavailable(undefined);
			try {
				await router.ready;
			} catch {
				return unavailable(undefined);
			}
			sync(state);
			// Read once: a swap during the call leaves it to finish on its own tools.
			const serving = state.current;
			return serving
				? serving.mcp.fetch(request, ...serverContext)
				: unavailable(state.error);
		},
		async refresh() {
			await router.ready;
			return sync(state, true);
		},
		dispose: () => stopAll(state),
	};
}
