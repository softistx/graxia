import { SUBGRAPH_TOKEN_PARAM } from '@softistx/graxia-federation/token';
import { SubgraphError } from '../errors';
import type { SubgraphTarget } from './call';
import { asResult, type SubgraphResult } from './response';
import { DONE, type Link, link, type Upstream } from './upstream';

/** The WebSocket subprotocol of graphql-transport-ws. */
const SUBPROTOCOL = 'graphql-transport-ws';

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
	/** The most results held for a client that reads slowly; {@link MAX_BUFFERED} by default. */
	readonly maxBuffered?: number;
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

/** One message of the server. */
interface Message {
	readonly type: string;
	readonly id?: unknown;
	readonly payload?: unknown;
}

/** One message of the server, parsed, or `undefined` when it is not one. */
function parse(data: unknown): Message | undefined {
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

/** The state one socket's handlers share: plain data, changed by the functions below. */
interface Socket {
	readonly target: SubgraphTarget;
	readonly open: Link;
	readonly socket: WebSocket;
	readonly body: string;
	readonly max: number;
	readonly queue: IteratorResult<SubgraphResult, void>[];
	readonly ready: PromiseWithResolvers<Upstream>;
	upstream: Upstream | undefined;
	failed: unknown;
	waiting: PromiseWithResolvers<void> | undefined;
	ended: boolean;
	acked: boolean;
}

/** Ends the stream, with the error a reader sees after the results already held. */
function end(ctx: Socket, error?: unknown): void {
	if (ctx.ended) return;
	ctx.ended = true;
	ctx.failed = error;
	ctx.waiting?.resolve();
}

/** Tells the subgraph the operation is over, then closes the socket. */
async function shut(ctx: Socket): Promise<void> {
	const { socket } = ctx;
	end(ctx);
	ctx.open.abort();
	if (socket.readyState === WebSocket.OPEN)
		socket.send(JSON.stringify({ type: 'complete', id: OPERATION_ID }));
	if (socket.readyState < WebSocket.CLOSING) socket.close(1000);
}

/** Fails the opening (or the stream) with `error`, and closes the socket. */
function refuse(ctx: Socket, error: unknown): void {
	const { subgraph, where } = ctx.target;
	const named = ctx.open.explain(error, () =>
		failure(
			subgraph,
			`The ${subgraph} subgraph could not be reached ${where}.`,
			error,
		),
	);
	ctx.ready.reject(named);
	end(ctx, named);
	void shut(ctx);
}

/** Holds one result for the reader, or fails the stream when the reader is too far behind. */
function push(ctx: Socket, result: SubgraphResult, last: boolean): void {
	const { subgraph } = ctx.target;
	if (ctx.queue.length >= ctx.max) {
		end(
			ctx,
			failure(
				subgraph,
				`The ${subgraph} subscription is more than ${ctx.max} results ahead of its client.`,
			),
		);
		void shut(ctx);
		return;
	}
	ctx.queue.push({ done: false, value: result });
	// An `error` message ends the operation: no `complete` follows.
	if (last) end(ctx);
	else ctx.waiting?.resolve();
}

/** The socket closed: before the acknowledgement it is a refusal, after it the stream ended early. */
function onClose(ctx: Socket, code: number): void {
	if (ctx.ended) return;
	const { subgraph } = ctx.target;
	let message = `The ${subgraph} subgraph closed the subscription before completing it (code ${code}).`;
	if (!ctx.acked)
		message =
			code === 1006
				? `The ${subgraph} subgraph could not be reached ${ctx.target.where}.`
				: code === 4401 || code === 4403
					? `The ${subgraph} subgraph refused the connection (code ${code}): the router's token or credentials were not accepted.`
					: `The ${subgraph} subgraph closed the connection before accepting it (code ${code}).`;
	const error = failure(subgraph, message);
	ctx.ready.reject(error);
	end(ctx, error);
	ctx.open.abort();
}

/** One `next` or `error` message of the operation. */
function onResult(ctx: Socket, message: Message): void {
	const result = asResult(
		message.type === 'next'
			? message.payload
			: { data: null, errors: message.payload },
	);
	if (result) {
		push(ctx, result, message.type === 'error');
		return;
	}
	const { subgraph } = ctx.target;
	end(
		ctx,
		new SubgraphError(
			'SUBGRAPH_BAD_RESPONSE',
			subgraph,
			`The ${subgraph} subgraph sent a message that is not a GraphQL response.`,
		),
	);
	void shut(ctx);
}

/** The acknowledgement: the operation is subscribed once, however many acks come. */
function onAck(ctx: Socket): void {
	if (ctx.acked) return;
	ctx.acked = true;
	ctx.open.established();
	ctx.socket.send(
		JSON.stringify({
			type: 'subscribe',
			id: OPERATION_ID,
			payload: JSON.parse(ctx.body),
		}),
	);
	if (ctx.upstream) ctx.ready.resolve(ctx.upstream);
}

function onMessage(ctx: Socket, data: unknown): void {
	const message = parse(data);
	if (!message) return;
	if (message.type === 'connection_ack') onAck(ctx);
	else if (message.type === 'ping')
		ctx.socket.send(JSON.stringify({ type: 'pong' }));
	else if (
		(message.type === 'next' || message.type === 'error') &&
		message.id === OPERATION_ID
	)
		onResult(ctx, message);
	else if (message.type === 'complete' && message.id === OPERATION_ID) {
		end(ctx);
		ctx.socket.close(1000);
	}
}

/** The next result held, or what ended the stream; waits when there is none yet. */
async function readNext(
	ctx: Socket,
): Promise<IteratorResult<SubgraphResult, void>> {
	for (;;) {
		const item = ctx.queue.shift();
		if (item) return item;
		if (ctx.ended) {
			if (ctx.failed) throw ctx.failed;
			return DONE;
		}
		ctx.waiting = Promise.withResolvers<void>();
		await ctx.waiting.promise;
	}
}

/**
 * Opens a subscription over graphql-transport-ws on Bun's `WebSocket`: one
 * socket per subscription, `connection_init` (carrying the router's token),
 * `connection_ack`, then `subscribe`. The target's `timeoutMs` covers the
 * acknowledgement. Closing sends `complete` and closes the socket.
 */
export function openWs(
	target: SubgraphTarget,
	{ body, headers, token, client, maxBuffered = MAX_BUFFERED }: WsRequest,
): Promise<Upstream> {
	const socket = new BunWebSocket(socketUrl(target.url), {
		protocols: [SUBPROTOCOL],
		headers: Object.fromEntries(headers),
	});
	const ctx: Socket = {
		target,
		open: link(target, client),
		socket,
		body,
		max: maxBuffered,
		queue: [],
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
			if (!ctx.ended)
				refuse(
					ctx,
					failure(
						subgraph,
						`The ${subgraph} subgraph could not be reached ${where}.`,
					),
				);
		}, 0);
	};
	socket.onclose = (event) => onClose(ctx, event.code);
	socket.onmessage = (event) => onMessage(ctx, event.data);
	return ctx.ready.promise;
}
