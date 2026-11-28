import type { Active } from '../active';
import { within } from '../drain';
import type { SwapState } from './state';

/** The time a replaced generation gets to wind down what the drain left, in milliseconds. */
export const GRACE_MS = 1_000;

/**
 * A replaced generation serves what started on it, then is disposed of: once
 * its requests, streams and sockets are over, or after `drainMs`, or when the
 * router is disposed. What is still running then is aborted after a
 * {@link GRACE_MS} grace (or the `timeout` `dispose` was given). Core's
 * `drain(timeout)` waits that long, aborts, then waits again, so a request
 * lives `drainMs` plus two graces at the most.
 */
export function retire<HostCtx extends object>(
	state: SwapState<HostCtx>,
	old: Active<HostCtx>,
): void {
	const forced = Promise.withResolvers<void>();
	state.forces.add(forced.resolve);
	const done = (async () => {
		await within(
			Promise.race([old.drain.whenIdle(), forced.promise]),
			state.parts.drainMs,
		);
		await old.graxia.dispose({ timeout: state.closeTimeout ?? GRACE_MS });
	})()
		.catch(state.parts.report)
		.finally(() => {
			state.forces.delete(forced.resolve);
			state.retiring.delete(done);
		});
	state.retiring.add(done);
}
