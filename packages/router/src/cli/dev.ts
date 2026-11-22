import { loadRouterConfig } from '../config/load';
import { startDev } from '../dev/start';
import type { Parsed } from './args';
import { CliFailure, EXIT, type Io } from './io';
import { portOf } from './port';
import { signals } from './signals';

/**
 * `dev`: runs the config's subgraph commands, composes, serves the router and
 * recomposes on every change to the SDL. SIGINT and SIGTERM stop the watchers,
 * the router and the subgraph processes; a second signal exits at once.
 */
export async function devCommand(parsed: Parsed, io: Io): Promise<number> {
	const config = await loadRouterConfig(parsed.config);
	const where = {
		port: portOf(config.server?.port),
		hostname: config.server?.hostname,
	};
	const { stopped, off } = signals(io);
	const cancel = new AbortController();
	const stopping = stopped.then((signal) => {
		cancel.abort();
		return signal;
	});
	try {
		const dev = await Promise.race([
			startDev(config, where, io, cancel.signal),
			stopping.then(() => undefined),
		]);
		if (dev === undefined) {
			// A signal arrived during startup: startDev unwinds itself once cancelled.
			io.err('graxia-router stopped');
			return EXIT.ok;
		}
		io.out(`graxia-router dev listening on ${dev.url}`);
		const signal = await stopping;
		io.err(`${signal} received: stopping`);
		await dev.stop();
	} catch (error) {
		if (cancel.signal.aborted && !(error instanceof CliFailure)) return EXIT.ok;
		throw error;
	} finally {
		off();
	}
	io.err('graxia-router stopped');
	return EXIT.ok;
}
