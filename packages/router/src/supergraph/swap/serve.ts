import type { GraxiaServeOptions, GraxiaSocketData } from '@softistx/graxia';
import { probeAnswer } from '../../health';
import type { ServeRoutes } from '../../serve-routes';
import { checkRoutes, reservedPaths } from '../../serve-routes';
import { stableWebsocket, upgradedBy } from '../dispatch';
import { type Swap, type SwapState, servingOf } from './state';

/** The `websocket` handler of the router, made once. */
export function websocketOf<HostCtx extends object>(
	state: SwapState<HostCtx>,
): Bun.WebSocketHandler<GraxiaSocketData> {
	const first = servingOf(state, 'websocket');
	state.websocket ??= stableWebsocket(
		first.graxia.websocket,
		() => state.active,
	);
	return state.websocket;
}

/**
 * `upgrade` on the generation that serves. The socket counts on that
 * generation's drain from now, not from its `open`: a swap between the two
 * cannot dispose of it before it opens. A refused upgrade ends the count.
 * An upgrade that succeeds but whose socket never opens keeps the count
 * until the generation's `drainMs`, which bounds it.
 */
export function upgradeOf<HostCtx extends object>(
	state: SwapState<HostCtx>,
): Swap<HostCtx>['upgrade'] {
	return async (request, server, ...[serverContext]) => {
		const active = servingOf(state, 'upgrade');
		const end = active.drain.enter();
		try {
			const refusal = await active.graxia.upgrade(
				request,
				server,
				upgradedBy(serverContext, { active, end }),
			);
			if (refusal) end();
			return refusal;
		} catch (error) {
			end();
			throw error;
		}
	};
}

/**
 * Gives the servers that listened before the first generation the router's
 * sockets: Bun reloads a running server's handlers, the port stays open.
 */
export function attachSockets<HostCtx extends object>(
	state: SwapState<HostCtx>,
): void {
	if (state.waiting.size === 0) return;
	const websocket = websocketOf(state);
	for (const server of state.waiting)
		(server as { reload(options: object): void }).reload({ websocket });
	state.waiting.clear();
}

/** The router's own `serve`: one `Bun.serve` whose fetch and sockets follow the swaps. */
export function serveOf<HostCtx extends object>(
	state: SwapState<HostCtx>,
	upgrade: Swap<HostCtx>['upgrade'],
): Swap<HostCtx>['serve'] {
	return (...[serveOptions]) => {
		// The cast: `GraxiaServeOptions` is a union over Bun's serve options and omits `serverContext`, which this router adds to its own `serve`.
		const { serverContext, ...bunOptions } = (serveOptions ??
			{}) as GraxiaServeOptions & {
			serverContext?: Record<string, unknown>;
			routes?: ServeRoutes;
		};
		checkRoutes(
			bunOptions.routes,
			reservedPaths(state.parts.path, state.parts.health),
		);
		// Without probes a server needs a generation, as it always did; with them it listens at once.
		const sockets =
			state.parts.health && !state.active ? undefined : websocketOf(state);
		// The cast: the spread `bunOptions` and the conditional `websocket` build an object TypeScript cannot match to one branch of Bun's serve-options union.
		const server = Bun.serve<GraxiaSocketData>({
			...(bunOptions as GraxiaServeOptions),
			...(sockets ? { websocket: sockets } : {}),
			fetch: (request, bun) => {
				const probe = probeAnswer(state.parts.health, state, request);
				if (probe) return probe;
				const current = state.active;
				if (!current) return new Response(null, { status: 503 });
				// The cast, once: the context argument of `fetch` and `upgrade` is a tuple that depends on `HostCtx` (required when the host context has required keys), which TypeScript cannot resolve for a generic `HostCtx`.
				const context = [{ ...serverContext, server: bun }] as never;
				return current.graxia.isUpgrade(request)
					? upgrade(request, bun, ...context)
					: current.fetch(request, ...context);
			},
		} as Bun.Serve.Options<GraxiaSocketData>);
		state.servers.add(server);
		if (!sockets) state.waiting.add(server);
		return server;
	};
}
