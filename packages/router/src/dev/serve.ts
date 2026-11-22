import type { GraxiaSocketData } from '@softistx/graxia';
import type { Router } from '../router-types';
import type { DevEvents } from './events';

/**
 * Serves `router` on `port`, with the dev event stream at its path. The
 * router's own `serve` has no room for another route, so this is
 * `Bun.serve` over `router.fetch`, `router.upgrade` and `router.websocket`,
 * as core's `serve` wires them. There are no health probes: `dev` is not
 * run behind a load balancer.
 */
export function serveDev(
	router: Router,
	events: DevEvents | undefined,
	where: { port: number; hostname?: string | undefined },
): Bun.Server<GraxiaSocketData> {
	return Bun.serve<GraxiaSocketData>({
		port: where.port,
		...(where.hostname === undefined ? {} : { hostname: where.hostname }),
		websocket: router.websocket,
		fetch(request, server) {
			const stream = events?.handle(request);
			if (stream) return stream;
			const context = { server } as never;
			return router.isUpgrade(request)
				? router.upgrade(request, server as never, context)
				: router.fetch(request, context);
		},
	});
}
