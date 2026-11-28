import type { Io } from '../cli/io';
import type { Composed } from './compose';
import type { DevError, DevEvents } from './events';

/** What the loop needs of the world: compose, and swap a new supergraph in. */
export interface LoopParts {
	/** Composes the subgraphs again; aborting `reads` cancels the SDL reads still waiting on a subgraph (`close` does). */
	compose(reads: AbortController): Promise<Composed>;
	/** Serves `sdl` through the router's swap; rejects, the old supergraph still serving, when the router will not serve it. Resolves to the supergraph's id. */
	apply(sdl: string): Promise<string>;
	events: DevEvents | undefined;
	io: Io;
}

/** Recomposes on demand. */
export interface DevLoop {
	/** Asks for a recomposition; one runs at a time, and a request made during a run asks for one more. Resolves once the run it asked for is done. */
	recompose(): Promise<void>;
	/** Refuses every later recomposition, cancels the SDL reads of the one running, and resolves once it is done. */
	close(): Promise<void>;
}

/** What the terminal says of a failure: the errors, then that the last good supergraph still serves. */
function failure(text: string): string {
	return `${text}\n\ngraxia-router dev: the last good supergraph keeps serving. Fix the error and save.`;
}

/** What the loop says on the terminal and the event stream: a failure, and the first success after it. */
function announcer(events: DevEvents | undefined, io: Io) {
	let failing = false;
	return {
		fail(errors: readonly DevError[], text: string): void {
			failing = true;
			io.err(failure(text));
			events?.publish({ type: 'error', errors, text });
		},
		succeed(id: string, changed: boolean): void {
			if (failing) {
				failing = false;
				io.out('graxia-router dev: recovered, the supergraph composes again.');
				events?.publish({ type: 'recovered', id });
			} else if (changed) {
				io.out('graxia-router dev: supergraph reloaded.');
				events?.publish({ type: 'reloaded', id });
			}
		},
	};
}

/**
 * The recompose loop of `graxia-router dev`: composes, swaps a new supergraph
 * in, and says so on the terminal and the event stream. A failure keeps the
 * supergraph that serves and is announced as `error`; the first success after
 * it is announced as `recovered`, and any other as `reloaded` when the
 * supergraph changed.
 */
export function createLoop(
	parts: LoopParts,
	first: { sdl: string; id: string },
): DevLoop {
	const { compose, apply, events, io } = parts;
	let serving = first;
	let running: Promise<void> | undefined;
	let again = false;
	let closed = false;
	let reading: AbortController | undefined;

	const { fail, succeed } = announcer(events, io);

	async function once(): Promise<void> {
		const reads = new AbortController();
		reading = reads;
		const composed = await compose(reads).finally(() => {
			reading = undefined;
		});
		if (closed) return;
		if (!composed.ok) return fail(composed.errors, composed.text);
		if (composed.sdl === serving.sdl) return succeed(serving.id, false);
		try {
			const id = await apply(composed.sdl);
			serving = { sdl: composed.sdl, id };
			succeed(id, true);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			fail(
				[
					{
						code: 'SUPERGRAPH_REFUSED',
						message,
						fix: 'The subgraphs compose, but the router cannot serve the result: fix what the message names, then save again.',
					},
				],
				message,
			);
		}
	}

	async function drain(): Promise<void> {
		do {
			again = false;
			try {
				await once();
			} catch (error) {
				// Cancelled by `close`: the stop asked for it, nothing to say.
				if (closed) break;
				// A bug or a subgraph that threw something unexpected: said, not fatal.
				io.err(
					`graxia-router dev: recomposition failed: ${error instanceof Error ? error.message : String(error)}`,
				);
			}
		} while (again && !closed);
	}

	return {
		async close() {
			closed = true;
			reading?.abort(new Error('graxia-router dev is stopping.'));
			await running;
		},
		recompose() {
			if (closed) return Promise.resolve();
			if (running) {
				again = true;
				return running;
			}
			running = drain().finally(() => {
				running = undefined;
			});
			return running;
		},
	};
}
