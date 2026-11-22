import { SubgraphError } from '../errors';
import type { SubgraphTarget } from './call';
import { asResult, type SubgraphResult } from './response';
import { DONE, link, type Upstream } from './upstream';

/** The WebSocket subprotocol of graphql-transport-ws. */
const SUBPROTOCOL = 'graphql-transport-ws';

/** The key of the `connection_init` payload a subgraph reads the router's token in (see `subgraphAuth`). */
export const TOKEN_PARAM = 'graxiaSubgraphToken';

/** The id of the one operation of a socket: the router opens one socket per subscription. */
const OPERATION_ID = '1';

/** The most results a socket may hold for a client that reads slowly; past it the subscription fails. */
export const MAX_BUFFERED = 1_000;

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
}

/** The `ws:` or `wss:` url of an http one. */
export function socketUrl(url: string): string {
	const parsed = new URL(url);
	parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
	return parsed.href;
}

function failure(
	subgraph: string,
	message: string,
	cause?: unknown,
): SubgraphError {
	return new SubgraphError('SUBGRAPH_UNAVAILABLE', subgraph, message, {
		cause,
	});
}

/** Bun's `WebSocket` also takes the subprotocols and the headers of the upgrade in an options object. */
const BunWebSocket = WebSocket as unknown as new (
	url: string,
	options: { protocols: string[]; headers: Record<string, string> },
) => WebSocket;

/** One message of the server, parsed, or `undefined` when it is not one. */
function parse(
	data: unknown,
): { type: string; id?: unknown; payload?: unknown } | undefined {
	if (typeof data !== 'string') return undefined;
	try {
		const message: unknown = JSON.parse(data);
		if (typeof message === 'object' && message !== null && 'type' in message)
			return message as { type: string };
	} catch {
		// Not JSON: ignored like any unknown message.
	}
	return undefined;
}

/**
 * Opens a subscription over graphql-transport-ws on Bun's `WebSocket`: one
 * socket per subscription, `connection_init` (carrying the router's token),
 * `connection_ack`, then `subscribe`. The target's `timeoutMs` covers the
 * acknowledgement. Closing sends `complete` and closes the socket.
 */
export function openWs(
	target: SubgraphTarget,
	{ body, headers, token, client }: WsRequest,
): Promise<Upstream> {
	const { subgraph } = target;
	const open = link(target, client);
	const queue: IteratorResult<SubgraphResult, void>[] = [];
	let failed: unknown;
	let waiting: PromiseWithResolvers<void> | undefined;
	let ended = false;
	const wake = () => waiting?.resolve();
	const end = (error?: unknown) => {
		if (ended) return;
		ended = true;
		failed = error;
		wake();
	};
	const socket = new BunWebSocket(socketUrl(target.url), {
		protocols: [SUBPROTOCOL],
		headers: Object.fromEntries(headers),
	});
	const ready = Promise.withResolvers<Upstream>();
	const complete = () => {
		if (socket.readyState === WebSocket.OPEN)
			socket.send(JSON.stringify({ type: 'complete', id: OPERATION_ID }));
	};
	const close = async () => {
		end();
		open.abort();
		complete();
		if (socket.readyState < WebSocket.CLOSING) socket.close(1000);
	};
	const upstream: Upstream = {
		status: 101,
		headers: new Headers(),
		async next() {
			for (;;) {
				const item = queue.shift();
				if (item) return item;
				if (ended) {
					if (failed) throw failed;
					return DONE;
				}
				waiting = Promise.withResolvers<void>();
				await waiting.promise;
			}
		},
		close,
	};
	const refuse = (error: unknown) => {
		const named = open.explain(error, () =>
			failure(
				subgraph,
				`The ${subgraph} subgraph could not be reached ${target.where}.`,
				error,
			),
		);
		ready.reject(named);
		end(named);
		void close();
	};
	open.signal.addEventListener(
		'abort',
		() => {
			if (!ended) refuse(open.signal.reason);
		},
		{ once: true },
	);
	socket.onopen = () =>
		socket.send(
			JSON.stringify({
				type: 'connection_init',
				...(token === undefined ? {} : { payload: { [TOKEN_PARAM]: token } }),
			}),
		);
	socket.onerror = () => {
		if (!ended)
			refuse(
				failure(
					subgraph,
					`The ${subgraph} subgraph could not be reached ${target.where}.`,
				),
			);
	};
	socket.onclose = (event) => {
		if (ended) return;
		const error = failure(
			subgraph,
			`The ${subgraph} subgraph closed the subscription before completing it (code ${event.code}).`,
		);
		ready.reject(error);
		end(error);
	};
	socket.onmessage = (event) => {
		const message = parse(event.data);
		switch (message?.type) {
			case 'connection_ack':
				open.established();
				socket.send(
					JSON.stringify({
						type: 'subscribe',
						id: OPERATION_ID,
						payload: JSON.parse(body),
					}),
				);
				ready.resolve(upstream);
				break;
			case 'ping':
				socket.send(JSON.stringify({ type: 'pong' }));
				break;
			case 'next':
			case 'error': {
				if (message.id !== OPERATION_ID) break;
				const result = asResult(
					message.type === 'next'
						? message.payload
						: { data: null, errors: message.payload },
				);
				if (!result) {
					const bad = new SubgraphError(
						'SUBGRAPH_BAD_RESPONSE',
						subgraph,
						`The ${subgraph} subgraph sent a message that is not a GraphQL response.`,
					);
					end(bad);
					void close();
					break;
				}
				if (queue.length >= MAX_BUFFERED) {
					end(
						failure(
							subgraph,
							`The ${subgraph} subscription is more than ${MAX_BUFFERED} results ahead of its client.`,
						),
					);
					void close();
					break;
				}
				queue.push({ done: false, value: result });
				// An `error` message ends the operation: no `complete` follows.
				if (message.type === 'error') end();
				else wake();
				break;
			}
			case 'complete':
				if (message.id === OPERATION_ID) {
					end();
					socket.close(1000);
				}
				break;
		}
	};
	return ready.promise;
}
