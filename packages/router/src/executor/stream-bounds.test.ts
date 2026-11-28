import { afterAll, describe, expect, test } from 'bun:test';
import type { SubgraphError } from '../errors';
import type { SubgraphTarget, Transport } from './call';
import { openSse, readEvents } from './sse-client';
import { openWs } from './ws';

const encoder = new TextEncoder();

/** A target with a cap of `max` bytes per event or message. */
function targetOf(
	max: number,
	url = 'http://feed.test/graphql',
	transport: Transport = (async () => new Response()) as unknown as Transport,
): SubgraphTarget {
	return {
		subgraph: 'feed',
		url,
		where: `at ${url}`,
		timeoutMs: 5_000,
		maxResponseBytes: max,
		transport,
	};
}

/** `openSse` over a body sent as `chunks`, then closed (an unbounded event is read to its end, never waited for). */
function sse(max: number, chunks: string[]) {
	const send = (async () =>
		new Response(
			new ReadableStream<Uint8Array>({
				start(controller) {
					for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
					controller.close();
				},
			}),
			{ headers: { 'content-type': 'text/event-stream' } },
		)) as unknown as Transport;
	return openSse(targetOf(max, undefined, send), {
		body: '{}',
		headers: new Headers(),
		transport: send,
		client: undefined,
	});
}

/** What reading the next result throws. */
async function failure(promise: Promise<unknown>): Promise<SubgraphError> {
	try {
		await promise;
	} catch (error) {
		return error as SubgraphError;
	}
	throw new Error('expected a failure');
}

const JSON_BODY = '{"data":{"n":"xxxxxxxxxxxx"}}';
/** The bytes of the one event `event: next` + `data: <JSON_BODY>`: its lines, line ends not counted. */
const EVENT_BYTES = 'event: next'.length + `data: ${JSON_BODY}`.length;

describe('an SSE event is bounded by maxResponseBytes', () => {
	test('an event without a blank line fails with SUBGRAPH_BAD_RESPONSE', async () => {
		const upstream = await sse(100, [
			'event: next\n',
			...Array.from({ length: 20 }, () => 'data: {"a":1}\n'),
		]);
		const error = await failure(upstream.next());
		expect(error.code).toBe('SUBGRAPH_BAD_RESPONSE');
		expect(error.message).toBe(
			'The feed subgraph sent a subscription event over maxResponseBytes (100 bytes).',
		);
	});

	test('one huge data line fails, ended by a line end or not', async () => {
		for (const tail of ['', '\n\n']) {
			const upstream = await sse(100, [
				`event: next\ndata: ${'x'.repeat(500)}${tail}`,
			]);
			const error = await failure(upstream.next());
			expect(error.code).toBe('SUBGRAPH_BAD_RESPONSE');
		}
	});

	test('a huge event split across many chunks fails', async () => {
		const upstream = await sse(100, [
			'event: next\ndata: ',
			...Array.from({ length: 50 }, () => 'xxxxxxxxxx'),
		]);
		expect((await failure(upstream.next())).code).toBe('SUBGRAPH_BAD_RESPONSE');
	});

	test('an event exactly at the limit passes, one byte more fails', async () => {
		const body = `event: next\ndata: ${JSON_BODY}\n\nevent: complete\ndata:\n\n`;
		const ok = await sse(EVENT_BYTES, [body]);
		expect(await ok.next()).toEqual({
			done: false,
			value: { data: { n: 'xxxxxxxxxxxx' } },
		});
		expect((await ok.next()).done).toBe(true);
		const over = await sse(EVENT_BYTES - 1, [body]);
		expect((await failure(over.next())).code).toBe('SUBGRAPH_BAD_RESPONSE');
	});

	test('the cap is per event: many small events pass', async () => {
		const small = `event: next\ndata: ${JSON_BODY}\n\n`;
		const upstream = await sse(EVENT_BYTES, [
			small.repeat(10),
			'event: complete\ndata:\n\n',
		]);
		for (let i = 0; i < 10; i++)
			expect((await upstream.next()).done).toBe(false);
		expect((await upstream.next()).done).toBe(true);
	});

	test('bytes are counted, not UTF-16 units', async () => {
		const data = `{"data":{"n":"${'é'.repeat(40)}"}}`;
		const lines = `event: next${`data: ${data}`}`;
		// The lines are under the cap in UTF-16 units, over it in bytes.
		const max = lines.length;
		expect(Buffer.byteLength(lines)).toBeGreaterThan(max);
		const upstream = await sse(max, [`event: next\ndata: ${data}\n\n`]);
		expect((await failure(upstream.next())).code).toBe('SUBGRAPH_BAD_RESPONSE');
	});
});

describe('an SSE event is read incrementally', () => {
	test('a line near the cap, in 1 KiB chunks, is read fast and passes', async () => {
		const max = 8 * 1024 * 1024;
		// `event: ping` is 11 bytes: the event is exactly at the cap.
		const line = `data: ${'x'.repeat(max - 11 - 6)}`;
		const chunks = ['event: ping\n'];
		for (let at = 0; at < line.length; at += 1024)
			chunks.push(line.slice(at, at + 1024));
		chunks.push('\n\n');
		const body = new ReadableStream<Uint8Array>({
			start(controller) {
				for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
				controller.close();
			},
		});
		const started = performance.now();
		const found: string[] = [];
		for await (const event of readEvents(
			body,
			new Promise<never>(() => {}),
			max,
		))
			found.push(event.event);
		expect(found).toEqual(['ping']);
		expect(performance.now() - started).toBeLessThan(1_500);
	});

	test('a multi-byte character split across two chunks is counted once', async () => {
		const bytes = encoder.encode(
			`event: next\ndata: ${JSON_BODY.replace('xxxxxxxxxxxx', 'ééééééé')}\n\n`,
		);
		const cut = bytes.indexOf(0xc3) + 1;
		const lines = EVENT_BYTES - 'xxxxxxxxxxxx'.length + 'ééééééé'.length * 2;
		const send = (async () =>
			new Response(
				new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(bytes.slice(0, cut));
						controller.enqueue(bytes.slice(cut));
						controller.close();
					},
				}),
				{ headers: { 'content-type': 'text/event-stream' } },
			)) as unknown as Transport;
		const open = (max: number) =>
			openSse(targetOf(max, undefined, send), {
				body: '{}',
				headers: new Headers(),
				transport: send,
				client: undefined,
			});
		expect((await (await open(lines)).next()).done).toBe(false);
		expect((await failure((await open(lines - 1)).next())).code).toBe(
			'SUBGRAPH_BAD_RESPONSE',
		);
	});

	test.each([
		['CRLF', '\r\n'],
		['a lone CR', '\r'],
	])('an event with %s line ends exactly at the cap passes', async (_, eol) => {
		const body = `event: next${eol}data: ${JSON_BODY}${eol}${eol}`;
		const upstream = await sse(EVENT_BYTES, [
			body,
			`event: complete${eol}${eol}`,
		]);
		expect((await upstream.next()).done).toBe(false);
		expect((await upstream.next()).done).toBe(true);
	});

	test('the body is cancelled when an event is over the cap', async () => {
		let cancelled = false;
		const send = (async () =>
			new Response(
				new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(
							encoder.encode(`event: next\ndata: ${'x'.repeat(500)}`),
						);
					},
					cancel() {
						cancelled = true;
					},
				}),
				{ headers: { 'content-type': 'text/event-stream' } },
			)) as unknown as Transport;
		const upstream = await openSse(targetOf(100, undefined, send), {
			body: '{}',
			headers: new Headers(),
			transport: send,
			client: undefined,
		});
		expect((await failure(upstream.next())).code).toBe('SUBGRAPH_BAD_RESPONSE');
		expect(cancelled).toBe(true);
	});
});

const servers: ReturnType<typeof Bun.serve>[] = [];
afterAll(() => {
	for (const server of servers) void server.stop(true);
});

/** A graphql-transport-ws server that acknowledges, then answers the subscription with `frame`. */
function wsServer(frame: string, onClose: () => void = () => {}) {
	const server = Bun.serve({
		port: 0,
		fetch(request, self) {
			if (
				self.upgrade(request, {
					headers: { 'sec-websocket-protocol': 'graphql-transport-ws' },
				})
			)
				return undefined;
			return new Response('no', { status: 400 });
		},
		websocket: {
			message(socket, raw) {
				const { type } = JSON.parse(String(raw));
				if (type === 'connection_init')
					socket.send(JSON.stringify({ type: 'connection_ack' }));
				if (type === 'subscribe') socket.send(frame);
			},
			close: onClose,
		},
	});
	servers.push(server);
	return `http://localhost:${server.port}/graphql`;
}

const next = (padding: string) =>
	JSON.stringify({
		type: 'next',
		id: '1',
		payload: { data: { n: padding } },
	});

function ws(max: number, frame: string, onClose?: () => void) {
	return openWs(targetOf(max, wsServer(frame, onClose)), {
		body: '{"query":"subscription { n }"}',
		headers: new Headers(),
		token: undefined,
		client: undefined,
	});
}

describe('a ws message is bounded by maxResponseBytes', () => {
	test('a frame over the limit fails with SUBGRAPH_BAD_RESPONSE', async () => {
		const upstream = await ws(200, next('x'.repeat(1_000)));
		const error = await failure(upstream.next());
		expect(error.code).toBe('SUBGRAPH_BAD_RESPONSE');
		expect(error.message).toBe(
			'The feed subgraph sent a subscription message over maxResponseBytes (200 bytes).',
		);
	});

	test('a message exactly at the limit passes, one byte more fails', async () => {
		const frame = next('x'.repeat(50));
		const size = Buffer.byteLength(frame);
		const ok = await ws(size, frame);
		expect(await ok.next()).toEqual({
			done: false,
			value: { data: { n: 'x'.repeat(50) } },
		});
		await ok.close();
		const over = await ws(size - 1, frame);
		expect((await failure(over.next())).code).toBe('SUBGRAPH_BAD_RESPONSE');
	});

	test('the socket is closed when a message is over the limit', async () => {
		const closed = Promise.withResolvers<void>();
		const upstream = await ws(200, next('x'.repeat(1_000)), closed.resolve);
		expect((await failure(upstream.next())).code).toBe('SUBGRAPH_BAD_RESPONSE');
		await closed.promise;
	});

	test('bytes are counted, not UTF-16 units', async () => {
		const frame = next('é'.repeat(50));
		expect(frame.length).toBeLessThan(Buffer.byteLength(frame));
		const upstream = await ws(frame.length, frame);
		expect((await failure(upstream.next())).code).toBe('SUBGRAPH_BAD_RESPONSE');
	});
});

describe('openWs', () => {
	test('a constructor that throws still aborts the hooks signal', async () => {
		let signal: AbortSignal | undefined;
		// A fragment is refused by the WebSocket constructor itself.
		await expect(
			Promise.resolve().then(() =>
				openWs(targetOf(1_000, 'http://localhost:1/graphql#frag'), {
					body: '{}',
					headers: new Headers(),
					token: undefined,
					client: undefined,
					opening: (opened) => {
						signal = opened;
					},
				}),
			),
		).rejects.toThrow();
		expect(signal?.aborted).toBe(true);
	});
});
