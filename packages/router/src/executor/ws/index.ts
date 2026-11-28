import { SUBGRAPH_TOKEN_PARAM } from '@softistx/graxia-federation/token';
import type { SubgraphTarget } from '../call';
import { link, type Upstream } from '../upstream';
import { onClose, onMessage } from './protocol';
import {
	failure,
	MAX_BUFFERED,
	MAX_BUFFERED_BYTES,
	readNext,
	refuse,
	type Socket,
	shut,
} from './state';

export { reconnecting } from './reconnect';
export { MAX_BUFFERED, MAX_BUFFERED_BYTES } from './state';

/** The WebSocket subprotocol of graphql-transport-ws. */
const SUBPROTOCOL = 'graphql-transport-ws';

/** What {@link openWs} sends. */
export interface WsRequest {
	/** The `{ query, variables, operationName }` JSON the socket subscribes with. */
	readonly body: string;
	/** The headers of the upgrade request. */
	readonly headers: Headers;
	/** The token of the `connection_init` payload, when the router signs. */
	readonly token: string | undefined;
	/** Aborted when the client leaves. */
	readonly client: AbortSignal | undefined;
	/** The most results held for a client that reads slowly; {@link MAX_BUFFERED} by default. */
	readonly maxBuffered?: number;
	/** The most bytes held for a client that reads slowly; {@link MAX_BUFFERED_BYTES} by default. */
	readonly maxBufferedBytes?: number;
	/** Told the signal of the opening (cut by the timeout, the client, or the socket closing) as soon as it exists. */
	readonly opening?: (signal: AbortSignal) => void;
}

/** The `ws:` or `wss:` url of an http one. */
export function socketUrl(url: string): string {
	const parsed = new URL(url);
	parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
	return parsed.href;
}

/** Bun's `WebSocket` also takes the subprotocols and the headers of the upgrade in an options object. */
const BunWebSocket = WebSocket as unknown as new (
	url: string,
	options: { protocols: string[]; headers: Record<string, string> },
) => WebSocket;

/**
 * Opens a subscription over graphql-transport-ws on Bun's `WebSocket`: one
 * socket per subscription, `connection_init` (carrying the router's token),
 * `connection_ack`, then `subscribe`. The target's `timeoutMs` covers the
 * acknowledgement. Closing sends `complete` and closes the socket.
 */
export function openWs(
	target: SubgraphTarget,
	{
		body,
		headers,
		token,
		client,
		maxBuffered = MAX_BUFFERED,
		maxBufferedBytes = MAX_BUFFERED_BYTES,
		opening,
	}: WsRequest,
): Promise<Upstream> {
	const open = link(target, client);
	// Before the socket exists, so a constructor that throws still cuts the hooks' signal.
	opening?.(open.signal);
	let socket: WebSocket;
	try {
		socket = new BunWebSocket(socketUrl(target.url), {
			protocols: [SUBPROTOCOL],
			headers: Object.fromEntries(headers),
		});
	} catch (error) {
		open.abort();
		throw error;
	}
	const ctx: Socket = {
		target,
		open,
		socket,
		body,
		max: maxBuffered,
		maxBytes: maxBufferedBytes,
		queue: [],
		held: 0,
		ready: Promise.withResolvers<Upstream>(),
		upstream: undefined,
		failed: undefined,
		waiting: undefined,
		ended: false,
		acked: false,
	};
	ctx.upstream = {
		status: 101,
		headers: new Headers(),
		next: () => readNext(ctx),
		close: () => shut(ctx),
	};
	const { subgraph, where } = target;
	ctx.open.signal.addEventListener(
		'abort',
		() => {
			if (!ctx.ended) refuse(ctx, ctx.open.signal.reason);
		},
		{ once: true },
	);
	socket.onopen = () =>
		socket.send(
			JSON.stringify({
				type: 'connection_init',
				...(token === undefined
					? {}
					: { payload: { [SUBGRAPH_TOKEN_PARAM]: token } }),
			}),
		);
	// A close event may follow (and say why): it is given a turn first.
	socket.onerror = () => {
		setTimeout(() => {
			if (ctx.ended) return;
			const message = ctx.acked
				? `The ${subgraph} subgraph's socket failed while the subscription was open.`
				: `The ${subgraph} subgraph could not be reached ${where}.`;
			refuse(ctx, failure(subgraph, message));
		}, 0);
	};
	socket.onclose = (event) => onClose(ctx, event.code);
	socket.onmessage = (event) => onMessage(ctx, event.data);
	return ctx.ready.promise;
}
