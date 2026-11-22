/** What a generation counts to know when nothing runs on it any more. */
export interface Drain {
	/** Counts one more use (a request, a stream, a socket); the returned function ends it, once. */
	enter(): () => void;
	/** Resolves when no use is left; at once when none is. */
	whenIdle(): Promise<void>;
}

/** A count of the requests, streams and sockets that run on one generation. */
export function createDrain(): Drain {
	let count = 0;
	let waiting: PromiseWithResolvers<void> | undefined;
	return {
		enter() {
			count++;
			let ended = false;
			return () => {
				if (ended) return;
				ended = true;
				if (--count === 0) {
					waiting?.resolve();
					waiting = undefined;
				}
			};
		},
		whenIdle() {
			if (count === 0) return Promise.resolve();
			waiting ??= Promise.withResolvers<void>();
			return waiting.promise;
		},
	};
}

/** Settles when `work` does or after `ms`, whichever comes first; never keeps a timer behind. */
export async function within(
	work: Promise<unknown>,
	ms: number,
): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const expired = new Promise<void>((resolve) => {
		timer = setTimeout(resolve, ms);
	});
	try {
		await Promise.race([work, expired]);
	} finally {
		clearTimeout(timer);
	}
}
