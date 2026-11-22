import { type Graxia, GraxiaExecuteError } from '@softistx/graxia';
import { notStarted, shuttingDown } from './responses';
import type { Start } from './start';

/**
 * `fetch` and `execute` of a router that may still be composing its
 * subgraphs or reading its supergraph: they wait for the first generation, as
 * core's wait for `ready`, then run on the one that serves.
 */
export function whileLoading<HostCtx extends object>(
	start: Start<HostCtx>,
): Pick<Graxia<HostCtx>, 'fetch' | 'execute'> {
	return {
		fetch: (...args) =>
			start.active?.fetch(...args) ??
			start.loaded.then(
				(active) => active.fetch(...args),
				() => (start.cancelled ? shuttingDown() : notStarted()),
			),
		execute: (args) =>
			start.active?.execute(args) ??
			start.loaded.then(
				(active) => active.execute(args),
				(failure: unknown) => {
					if (!start.cancelled) throw failure;
					throw new GraxiaExecuteError(
						'Server is shutting down.',
						shuttingDown(),
						{ cause: failure },
					);
				},
			),
	};
}
