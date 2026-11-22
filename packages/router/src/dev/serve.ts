import type { GraxiaSocketData } from '@softistx/graxia';
import type { Router } from '../router-types';
import type { DevEvents } from './events';

/**
 * The server-context key under which `dev` tells the GraphiQL plugin what it
 * runs: `{ explain: boolean, events: string | false }`. A copy of the key in
 * `packages/graphiql/src/options.ts` (see AGENTS.md, "Deliberate duplication").
 */
export const DEV_HINT = 'graxia.dev';

/**
 * Serves `router` on `port`, with the dev event stream at its path. The
 * router's own `serve` has no room for another route, so this is
 * `Bun.serve` over `router.fetch`, `router.upgrade` and `router.websocket`,
 * as core's `serve` wires them, and hands the GraphiQL plugin a `DEV_HINT` in the server context. There are no health probes: `dev` is not
 * run behind a load balancer.
 */
export function serveDev(
	router: Router,
	events: DevEvents | undefined,
	explain: boolean,
	where: { port: number; hostname?: string | undefined },
): Bun.Server<GraxiaSocketData> {
	return Bun.serve<GraxiaSocketData>({
		port: where.port,
		...(where.hostname === undefined ? {} : { hostname: where.hostname }),
		websocket: router.websocket,
		fetch(request, server) {
			const stream = events?.handle(request);
			if (stream) {
				// An event stream is idle between events: without this Bun closes it after its 10 s idleTimeout (core's stream-response.ts does the same).
				server.timeout(request, 0);
				return stream;
			}
			// `as never`: core types the server and the context by the router's host context, which `dev` does not have; core's own `serve` wires `{ server }` the same way.
			const context = {
				server,
				[DEV_HINT]: { explain, events: events?.path ?? false },
			} as never;
			return router.isUpgrade(request)
				? router.upgrade(request, server as never, context)
				: router.fetch(request, context);
		},
	});
}
