import { loadRouterConfig } from '../config/load';
import { createRouter } from '../create-router';
import { type Parsed, UsageError } from './args';
import { CliFailure, EXIT, type Io } from './io';

const DEFAULT_PORT = 4000;

/** Port in the config, else `PORT`, else 4000. A `PORT` that is not a port is a usage error, never a silent 4000. */
function portOf(configured: number | undefined): number {
	if (configured !== undefined) return configured;
	const fromEnv = process.env['PORT'];
	if (fromEnv === undefined || fromEnv === '') return DEFAULT_PORT;
	const port = /^\d+$/.test(fromEnv) ? Number(fromEnv) : Number.NaN;
	if (!Number.isInteger(port) || port > 65_535)
		throw new UsageError(
			`PORT must be a whole number from 0 to 65535, got ${JSON.stringify(fromEnv)}`,
		);
	return port;
}

/** Resolves with the name of the first SIGINT or SIGTERM; a second signal exits at once. The handlers go with `off`. */
function signals(io: Io): { stopped: Promise<string>; off(): void } {
	let first = true;
	let onSignal: (signal: string) => void = () => {};
	const stopped = new Promise<string>((resolve) => {
		onSignal = (signal) => {
			if (!first) {
				io.err('second signal: exiting without draining');
				process.exit(EXIT.failed);
			}
			first = false;
			resolve(signal);
		};
	});
	const onInt = () => onSignal('SIGINT');
	const onTerm = () => onSignal('SIGTERM');
	process.on('SIGINT', onInt);
	process.on('SIGTERM', onTerm);
	return {
		stopped,
		off() {
			process.off('SIGINT', onInt);
			process.off('SIGTERM', onTerm);
		},
	};
}

/**
 * `start`: serves the router with its health probes and stops it after the
 * requests in flight drain, on SIGINT or SIGTERM. A second signal exits at once.
 */
export async function startCommand(parsed: Parsed, io: Io): Promise<number> {
	const { server: where, ...options } = await loadRouterConfig(parsed.config);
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
