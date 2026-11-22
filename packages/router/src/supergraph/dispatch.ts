import type { GraxiaSocketData } from '@softistx/graxia';
import type { Active, SocketHandler } from './active';

/** Where the router records, in the `serverContext` of an upgrade, the generation that upgraded the socket (core's `SocketData` keeps it). */
const UPGRADED_BY = Symbol.for('graxia.router.upgradedBy');

/** The generation that upgrades a socket, and the function that ends the socket's count on its drain. */
export interface Upgrade<HostCtx extends object> {
	readonly active: Active<HostCtx>;
	readonly end: () => void;
}

/** `serverContext` with the upgrade recorded in it. */
export function upgradedBy<HostCtx extends object, Context extends object>(
	serverContext: Context | undefined,
	upgrade: Upgrade<HostCtx>,
): Context {
	return { ...serverContext, [UPGRADED_BY]: upgrade } as Context;
}

/**
 * The one `websocket` handler of a router, whatever generation serves: each
 * socket goes to the generation that upgraded it, from `open` to `close`, so
 * its subscription keeps its schema across a swap and ends with `1001` when
 * that generation is disposed. A socket counts on its generation's drain from
 * its upgrade (see `upgradedBy`) to its close. Bun's static options
 * (`maxPayloadLength`, ...) are the first generation's and do not change at a
 * swap.
 */
export function stableWebsocket<HostCtx extends object>(
	first: SocketHandler,
	current: () => Active<HostCtx> | undefined,
): SocketHandler {
	const owners = new WeakMap<
		GraxiaSocketData,
		{ handler: SocketHandler; end: () => void }
	>();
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
			const upgrade = (ws.data.serverContext as Record<symbol, unknown>)[
				UPGRADED_BY
			] as Upgrade<HostCtx> | undefined;
			const active = upgrade?.active ?? current();
			if (!active) return ws.close(1013, 'The router is not ready');
			const owner = {
				handler: active.graxia.websocket,
				end: upgrade?.end ?? active.drain.enter(),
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
