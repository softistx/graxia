import { loadRouterConfig } from '../config/load';
import { createRouter } from '../create-router';
import type { Parsed } from './args';
import { CliFailure, EXIT, type Io } from './io';
import { portOf } from './port';
import { signals } from './signals';

/**
 * `start`: serves the router with its health probes and stops it after the
 * requests in flight drain, on SIGINT or SIGTERM. A second signal exits at once.
 */
export async function startCommand(parsed: Parsed, io: Io): Promise<number> {
	const {
		server: where,
		dev: _dev,
		...options
	} = await loadRouterConfig(parsed.config);
	const port = portOf(where?.port);
	const router = createRouter({ ...options, health: options.health ?? true });
	const { stopped, off } = signals(io);
	try {
		const server = router.serve({
			port,
			...(where?.hostname === undefined ? {} : { hostname: where.hostname }),
		});
		io.out(`graxia-router listening on ${server.url}`);
		const failed = router.ready.then(
			() => new Promise<never>(() => {}),
			(error: unknown) => {
				// The listener is up, but no supergraph loaded: a failed run, not a bad input.
				throw new CliFailure(
					error instanceof Error ? error.message : String(error),
					EXIT.failed,
				);
			},
		);
		const signal = await Promise.race([stopped, failed]);
		io.err(`${signal} received: draining`);
	} finally {
		try {
			await router.dispose();
		} finally {
			off(); // after the drain, so that a second signal still reaches the handler
		}
	}
	io.err('graxia-router stopped');
	return EXIT.ok;
}
