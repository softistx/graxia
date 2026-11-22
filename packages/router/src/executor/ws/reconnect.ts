import type { Upstream } from '../upstream';
import { SocketAged } from './state';

/** A reopened socket that reaches its age limit sooner than this after opening ends the stream: no hot loop. */
export const MIN_LIFE_MS = 500;

/**
 * Wraps a socket upstream so a socket that reached its subgraph's age limit
 * (closed with 4403 after the acknowledgement, see `maxConnectionAgeSeconds`
 * of `subgraphAuth`) is replaced: `reopen` opens a new socket, with a freshly
 * signed token, and subscribes the same operation, and the stream goes on.
 * Events the subgraph publishes between the close and the new
 * acknowledgement are missed.
 *
 * It stays bounded: a `reopen` that rejects (the new socket was refused
 * before its acknowledgement) or gives `undefined` ends the stream with the
 * error of the socket that closed (the refusal is its `cause`), and a reopened socket that is closed again
 * within `minLifeMs` of opening ends it too.
 */
export function reconnecting(
	first: Upstream,
	reopen: (aged: SocketAged) => Promise<Upstream | undefined>,
	minLifeMs = MIN_LIFE_MS,
): Upstream {
	let current = first;
	let openedAt: number | undefined;
	let closed = false;
	return {
		status: first.status,
		headers: first.headers,
		async next() {
			for (;;) {
				try {
					return await current.next();
				} catch (error) {
					if (!(error instanceof SocketAged)) throw error;
					if (closed) return { done: true, value: undefined };
					if (
						openedAt !== undefined &&
						performance.now() - openedAt < minLifeMs
					)
						throw error;
					let cause: unknown;
					const next = await reopen(error).catch((failed: unknown) => {
						cause = failed;
						return undefined;
					});
					if (!next) {
						// The refusal of the new socket is kept as the cause of the ending error.
						if (cause !== undefined && error.cause === undefined)
							error.cause = cause;
						throw error;
					}
					current = next;
					openedAt = performance.now();
					if (closed) await next.close();
				}
			}
		},
		close() {
			closed = true;
			return current.close();
		},
	};
}
