/**
 * Calls `tick` every `everyMs` milliseconds, the next wait starting when the
 * last tick settled, so a slow read is never overlapped by the next one. A
 * tick that throws does not stop the poll: `tick` is expected to report its
 * own failures. Returns a function that stops it; the timer never keeps the
 * process alive.
 */
export function poll(everyMs: number, tick: () => Promise<void>): () => void {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let stopped = false;
	const schedule = () => {
		timer = setTimeout(async () => {
			try {
				await tick();
			} catch {
				// Reported by the tick.
			}
			if (!stopped) schedule();
		}, everyMs);
		timer.unref();
	};
	schedule();
	return () => {
		stopped = true;
		clearTimeout(timer);
	};
}
