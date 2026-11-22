import type { Mcp } from '@softistx/graxia-mcp';
import type { SupergraphInfo } from '../plugins/types';
import type { Router } from '../router-types';
import { buildMcp } from './build';
import { RouterMcpError } from './errors';
import {
	DEFAULT_MCP_DRAIN_MS,
	type RouterMcp,
	type RouterMcpOptions,
	type RouterMcpRefresh,
} from './options';

/** The tools of one supergraph. */
interface Built<HostCtx extends object> {
	readonly id: string;
	readonly mcp: Mcp<HostCtx>;
}

/** Where a failure goes: `onError`, `console.error` by default, never throwing. */
function reporterOf(
	option: RouterMcpOptions['onError'],
): (error: unknown) => void {
	if (option === false) return () => {};
	const sink =
		option ?? ((error: unknown) => console.error('[graxia/router-mcp]', error));
	return (error) => {
		try {
			sink(error);
		} catch {}
	};
}

/** The answer of an endpoint that has no tools to serve: 503, with a `fix`. */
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
 * `refresh()` finds another supergraph id, and the tools of the old one
 * finish their requests for `drainMs`. A supergraph that cannot be served
 * as tools keeps the previous ones (see {@link RouterMcpError}).
 *
 * Tool calls run through `router.execute`: the plan, the subgraphs, the
 * plugins, the context and the auth of an HTTP request. Mount `mcp.fetch`
 * like `createMcp`'s.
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
	const report = reporterOf(options.onError);
	const drainMs = options.drainMs ?? DEFAULT_MCP_DRAIN_MS;
	const retiring = new Map<Mcp<HostCtx>, Timer>();
	let current: Built<HostCtx> | undefined;
	let failedId: string | undefined;
	let lastError: RouterMcpError | undefined;
	let disposed = false;

	const retire = (mcp: Mcp<HostCtx>) => {
		const timer = setTimeout(() => {
			retiring.delete(mcp);
			mcp.dispose().catch(report);
		}, drainMs);
		timer.unref();
		retiring.set(mcp, timer);
	};

	/** Builds the tools of the supergraph served now, unless they exist or failed already (`force` tries again). */
	function sync(force = false): RouterMcpRefresh {
		let info: SupergraphInfo;
		try {
			info = router.supergraph;
		} catch {
			return { id: current?.id, changed: false };
		}
		const same = { id: current?.id, changed: false };
		if (disposed || current?.id === info.id) return same;
		if (failedId === info.id && !force) return same;
		try {
			const built = { id: info.id, mcp: buildMcp(router, info, options) };
			if (current) retire(current.mcp);
			current = built;
			failedId = undefined;
			lastError = undefined;
			return { id: info.id, changed: true };
		} catch (cause) {
			failedId = info.id;
			const code = current ? 'MCP_SWAP_FAILED' : 'MCP_START_FAILED';
			const error = new RouterMcpError(code, info.id, current?.id, cause);
			if (!current) lastError = error;
			report(error);
			return { ...same, error };
		}
	}

	const ready = router.ready.then(() => {
		sync();
		if (!current) throw lastError;
	});
	ready.catch(() => {});

	return {
		ready,
		get supergraphId() {
			return current?.id;
		},
		get metadataPath() {
			return current?.mcp.metadataPath;
		},
		metadata: (request) =>
			current?.mcp.metadata(request) ?? unavailable(lastError),
		async fetch(request, ...serverContext) {
			if (disposed) return unavailable(undefined);
			try {
				await router.ready;
			} catch {
				return unavailable(undefined);
			}
			sync();
			// The instance is read once: a swap during the call leaves it to finish on its own tools.
			const serving = current;
			return serving
				? serving.mcp.fetch(request, ...serverContext)
				: unavailable(lastError);
		},
		async refresh() {
			await router.ready;
			return sync(true);
		},
		async dispose() {
			disposed = true;
			const stopping = [current?.mcp, ...retiring.keys()];
			for (const timer of retiring.values()) clearTimeout(timer);
			retiring.clear();
			await Promise.all(stopping.map((mcp) => mcp?.dispose()));
		},
	};
}
