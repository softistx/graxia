import type { GraxiaSocketData } from '@softistx/graxia';
import type { Active, SocketHandler } from './active';

/** Where the router records, in the `serverContext` of an upgrade, the generation that upgraded the socket (core's `SocketData` keeps it). */
const UPGRADED_BY = Symbol.for('graxia.router.upgradedBy');

/** A socket's generation, and the function that ends its count on that generation's drain. */
interface Owner {
	readonly handler: SocketHandler;
	readonly end: () => void;
}

/** `serverContext` with the generation that upgrades the socket recorded in it. */
export function upgradedBy<Context extends object>(
	serverContext: Context | undefined,
	active: Active<object>,
): Context {
	return { ...serverContext, [UPGRADED_BY]: active } as Context;
}

/**
 * The one `websocket` handler of a router, whatever generation serves: each
 * socket goes to the generation that upgraded it, from `open` to `close`, so
 * its subscription keeps its schema across a swap and ends with `1001` when
 * that generation is disposed. The sockets count on their generation's drain.
 * Bun's static options (`maxPayloadLength`, …) are the first generation's and
 * do not change at a swap.
 */
export function stableWebsocket(
	first: SocketHandler,
	current: () => Active<object> | undefined,
): SocketHandler {
	const owners = new WeakMap<GraxiaSocketData, Owner>();
	const {
		open: _open,
		message: _message,
		drain: _drain,
		close: _close,
		...fixed
	} = first;
	return {
		...fixed,
		open(ws) {
			const upgraded = (ws.data.serverContext as Record<symbol, unknown>)[
				UPGRADED_BY
			] as Active<object> | undefined;
			const active = upgraded ?? current();
			if (!active) return ws.close(1013, 'The router is not ready');
			const owner = {
				handler: active.graxia.websocket as SocketHandler,
				end: active.drain.enter(),
			};
			owners.set(ws.data, owner);
			owner.handler.open?.(ws);
		},
		message: (ws, message) =>
			owners.get(ws.data)?.handler.message?.(ws, message),
		drain: (ws) => owners.get(ws.data)?.handler.drain?.(ws),
		close(ws, code, reason) {
			const owner = owners.get(ws.data);
			owners.delete(ws.data);
			try {
				owner?.handler.close?.(ws, code, reason);
			} finally {
				owner?.end();
			}
		},
	};
}
