import { loadRouterConfig } from '../config/load';
import { createRouter } from '../create-router';
import type { Parsed } from './args';
import { EXIT, type Io } from './io';

const DEFAULT_PORT = 4000;

/** Port in the config, else `PORT`, else 4000. */
function portOf(configured: number | undefined): number {
	if (configured !== undefined) return configured;
	const fromEnv = Number(process.env['PORT']);
	return Number.isInteger(fromEnv) && fromEnv >= 0 && process.env['PORT']
		? fromEnv
		: DEFAULT_PORT;
}

/**
 * `start`: serves the router with its health probes and stops it after the
 * requests in flight drain, on SIGINT or SIGTERM. A second signal exits at once.
 */
export async function startCommand(parsed: Parsed, io: Io): Promise<number> {
	const { server: where, ...options } = await loadRouterConfig(parsed.config);
	const router = createRouter({ ...options, health: options.health ?? true });
	const server = router.serve({
		port: portOf(where?.port),
		...(where?.hostname === undefined ? {} : { hostname: where.hostname }),
	});
	io.out(`graxia-router listening on ${server.url}`);
	const stopped = new Promise<string>((resolve) => {
		let first = true;
		const onSignal = (signal: string) => {
			if (!first) process.exit(EXIT.failed);
			first = false;
			resolve(signal);
		};
		process.on('SIGINT', () => onSignal('SIGINT'));
		process.on('SIGTERM', () => onSignal('SIGTERM'));
	});
	const failed = router.ready.then(
		() => new Promise<never>(() => {}),
		(error: unknown) => {
			throw error;
		},
	);
	try {
		const signal = await Promise.race([stopped, failed]);
		io.err(`${signal} received: draining`);
	} finally {
		await router.dispose();
	}
	io.err('graxia-router stopped');
	return EXIT.ok;
}
