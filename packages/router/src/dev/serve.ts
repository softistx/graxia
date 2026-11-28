import type { GraxiaSocketData } from '@softistx/graxia';
import type { Router } from '../router-types';
import type { ServeRoutes } from '../serve-routes';
import type { DevEvents } from './events';

/**
 * The server-context key under which `dev` tells the GraphiQL plugin what it
 * runs: `{ explain: boolean, events: string | false }`. A copy of the key in
 * `packages/graphiql/src/options.ts` (see AGENTS.md, "Deliberate duplication").
 */
export const DEV_HINT = 'graxia.dev';

/**
 * Serves `router` on `port` with its own `serve`: the dev event stream is a
 * route beside `/graphql`, and the GraphiQL plugin gets a `DEV_HINT` in the
 * server context. There are no health probes unless the config turns on
 * `health`: `dev` is not run behind a load balancer.
 */
export function serveDev(
	router: Router,
	events: DevEvents | undefined,
	explain: boolean,
	where: { port: number; hostname?: string | undefined },
): Bun.Server<GraxiaSocketData> {
	return router.serve({
		port: where.port,
		...(where.hostname === undefined ? {} : { hostname: where.hostname }),
		serverContext: {
			[DEV_HINT]: { explain, events: events?.path ?? false },
		},
		...(events ? { routes: eventRoutes(events) } : {}),
	});
}

/** The event stream as a route. */
function eventRoutes(events: DevEvents): ServeRoutes {
	return {
		[events.path]: (request, server) => {
			// An event stream is idle between events: without this Bun closes it after its 10 s idleTimeout (core's stream-response.ts does the same).
			server.timeout(request, 0);
			return events.handle(request) ?? new Response(null, { status: 404 });
		},
	};
}
