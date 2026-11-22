import { disposedWhileReloading, type SwapState } from './state';

/**
 * Disposes of the router's generations, in core's order: the servers are told
 * to stop first but not awaited (Bun's `stop()` waits for the open sockets and
 * streams, which disposing of the generation ends), then the generations are
 * disposed of, then the stops are awaited.
 */
export async function close<HostCtx extends object>(
	state: SwapState<HostCtx>,
	options?: { timeout?: number },
): Promise<void> {
	state.closed = true;
	state.closeTimeout = options?.timeout;
	state.stop?.();
	state.reads.abort(disposedWhileReloading());
	for (const force of state.forces) force();
	const stopped = [...state.servers].map((server) => server.stop());
	await state.last;
	await state.active?.graxia.dispose(options);
	await Promise.all(state.retiring);
	await Promise.all(stopped);
}
