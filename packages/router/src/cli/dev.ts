import { loadRouterConfig } from '../config/load';
import { killLiveChildren } from '../dev/spawn';
import { type Dev, startDev } from '../dev/start';
import type { Parsed } from './args';
import { EXIT, type Io } from './io';
import { portOf } from './port';
import { signals } from './signals';

/**
 * `dev`: runs the config's subgraph commands, composes, serves the router and
 * recomposes on every change to the SDL. SIGINT and SIGTERM stop the watchers,
 * the router and the subgraph processes; a second signal kills the subgraph
 * processes and exits at once. A signal during startup cancels it, and the
 * exit follows the real unwind.
 */
export async function devCommand(parsed: Parsed, io: Io): Promise<number> {
	const config = await loadRouterConfig(parsed.config);
	const where = {
		port: portOf(config.server?.port),
		hostname: config.server?.hostname,
	};
	const { stopped, off } = signals(io, killLiveChildren);
	const cancel = new AbortController();
	const stopping = stopped.then((signal) => {
		cancel.abort();
		return signal;
	});
	try {
		const starting = startDev(config, where, io, cancel.signal);
		const settled = starting.then(
			(dev) => ({ dev }),
			(error: unknown) => ({ error }),
		);
		const outcome = await Promise.race([settled, stopping]);
		if (typeof outcome === 'string') {
			io.err(`${outcome} received: stopping`);
			await finish(starting);
			io.err('graxia-router stopped');
			return EXIT.ok;
		}
		if ('error' in outcome) throw outcome.error;
		io.out(`graxia-router dev listening on ${outcome.dev.url}`);
		const signal = await stopping;
		io.err(`${signal} received: stopping`);
		await outcome.dev.stop();
	} finally {
		off();
	}
	io.err('graxia-router stopped');
	return EXIT.ok;
}

/** Waits for a cancelled start to unwind; a start that got through anyway is stopped. A cancelled start has nothing to report. */
async function finish(starting: Promise<Dev>): Promise<void> {
	try {
		await (await starting).stop();
	} catch {
		// Cancelled or refused while it unwound: it has already stopped what it started.
	}
}
