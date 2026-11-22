import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { SubgraphError } from './errors';
import { openWs } from './executor/ws';
import { SocketAged } from './executor/ws/state';
import { closedUrl, serveRaw } from './fixtures.test-util';
import { createRouter } from './index';
import { startFeed, startStack } from './subscriptions.test-util';
import { subscribeSse } from './subscriptions-client.test-util';
import { until } from './supergraph/versions.test-util';

type Stack = Awaited<ReturnType<typeof startStack>>;
let stack: Stack;
beforeAll(async () => {
	stack = await startStack();
});
afterAll(() => stack.stop());

const JOINED = 'subscription { userJoined { id } }';
const event = (name: string, data: string) =>
	`event: ${name}\ndata: ${data}\n\n`;
const codes = (errors: any[] | undefined) =>
	errors?.map((e) => e.extensions?.code);

function over(url: string, subscriptions: 'sse' | 'ws', timeoutMs = 2_000) {
	return createRouter({
		supergraph: stack.sdl,
		subgraphs: { feed: { url, subscriptions, timeoutMs } },
		onUnexpected: false,
		maskErrors: false,
	});
}

describe('subscriptions option', () => {
	test('refuses a value that is not sse or ws', () => {
		expect(() =>
			createRouter({
				supergraph: stack.sdl,
				subgraphs: { feed: { subscriptions: 'polling' as never } },
			}),
		).toThrow(/subscriptions/);
	});

	test('refuses ws for a subgraph run in process', () => {
		const feed = startFeed(false, false);
		expect(() =>
			createRouter({
				supergraph: stack.sdl,
				subgraphs: { feed: { app: feed.app, subscriptions: 'ws' as never } },
			}),
		).toThrow(/app of this process/);
	});
});

describe('a subgraph run in process', () => {
	test('streams its events through fetch, with the field of another subgraph', async () => {
		const feed = startFeed(false, false);
		await using router = createRouter({
			supergraph: stack.sdl,
			subgraphs: { feed: { app: feed.app } },
			onUnexpected: false,
		});
		const seen = await subscribeSse(
			router,
			'subscription { userJoined { id name } }',
		);
		await until(() => feed.open() === 1);
		feed.push('u2');
		await seen.events(1);
		expect(seen.results[0]).toEqual({
			data: { userJoined: { id: 'u2', name: 'Grace' } },
		});
		await seen.leave();
		await until(() => feed.log.includes('closed'));
		await feed.stop();
	});
});

describe('an upstream that misbehaves', () => {
	test('an event stream that ends without complete is SUBGRAPH_UNAVAILABLE', async () => {
		const raw = serveRaw(
			() =>
				new Response(event('next', '{"data":{"userJoined":{"id":"u1"}}}'), {
					headers: { 'content-type': 'text/event-stream' },
				}),
		);
		await using router = over(raw.url, 'sse');
		const seen = await subscribeSse(router, JOINED);
		await seen.done;
		expect(seen.results[0]?.data).toEqual({ userJoined: { id: 'u1' } });
		expect(codes(seen.results.at(-1)?.errors)).toContain(
			'SUBGRAPH_UNAVAILABLE',
		);
		await raw.stop();
	});

	test('a JSON answer to the subscription is read as its one result', async () => {
		const raw = serveRaw(() =>
			Response.json({ errors: [{ message: 'nope' }] }),
		);
		await using router = over(raw.url, 'sse');
		const seen = await subscribeSse(router, JOINED);
		await seen.done;
		expect(seen.results.at(-1)?.errors?.length).toBeGreaterThan(0);
		await raw.stop();
	});

	test('an answer that is not GraphQL is SUBGRAPH_BAD_RESPONSE', async () => {
		const raw = serveRaw(
			() => new Response('<html>oops</html>', { status: 200 }),
		);
		await using router = over(raw.url, 'sse');
		const seen = await subscribeSse(router, JOINED);
		await seen.done;
		expect(codes(seen.results.at(-1)?.errors)).toContain(
			'SUBGRAPH_BAD_RESPONSE',
		);
		await raw.stop();
	});

	test.each(['sse', 'ws'] as const)(
		'a subgraph nobody listens at is SUBGRAPH_UNAVAILABLE over %s',
		async (transport) => {
			await using router = over(await closedUrl(), transport);
			const seen = await subscribeSse(router, JOINED);
			await seen.done;
			expect(codes(seen.results.at(-1)?.errors)).toContain(
				'SUBGRAPH_UNAVAILABLE',
			);
		},
	);

	test('a socket that is never acknowledged is SUBGRAPH_TIMEOUT', async () => {
		const server = Bun.serve({
			hostname: '127.0.0.1',
			port: 0,
			fetch(request, srv) {
				if (srv.upgrade(request)) return;
				return new Response('no', { status: 400 });
			},
			websocket: { message() {} },
		});
		await using router = over(
			`http://127.0.0.1:${server.port}/graphql`,
			'ws',
			150,
		);
		const seen = await subscribeSse(router, JOINED);
		await seen.done;
		expect(codes(seen.results.at(-1)?.errors)).toContain('SUBGRAPH_TIMEOUT');
		await server.stop(true);
	});

	test('a ws subgraph that answers with an error message ends the stream with it', async () => {
		const server = Bun.serve({
			hostname: '127.0.0.1',
			port: 0,
			fetch(request, srv) {
				if (
					srv.upgrade(request, {
						headers: { 'sec-websocket-protocol': 'graphql-transport-ws' },
					})
				)
					return;
				return new Response('no', { status: 400 });
			},
			websocket: {
				message(socket, raw) {
					const message = JSON.parse(String(raw));
					if (message.type === 'connection_init')
						socket.send(JSON.stringify({ type: 'connection_ack' }));
					if (message.type === 'subscribe')
						socket.send(
							JSON.stringify({
								id: message.id,
								type: 'error',
								payload: [{ message: 'refused by the subgraph' }],
							}),
						);
				},
			},
		});
		await using router = over(`http://127.0.0.1:${server.port}/graphql`, 'ws');
		const seen = await subscribeSse(router, JOINED);
		await seen.done;
		expect(JSON.stringify(seen.results)).toContain('refused by the subgraph');
		await server.stop(true);
	});
});

/** A graphql-transport-ws server whose `onMessage` answers each client message. */
function serveWs(
	onMessage: (socket: Bun.ServerWebSocket<unknown>, message: any) => void,
	onClose: () => void = () => {},
) {
	const server = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		fetch(request, srv) {
			if (
				srv.upgrade(request, {
					headers: { 'sec-websocket-protocol': 'graphql-transport-ws' },
				})
			)
				return;
			return new Response('no', { status: 400 });
		},
		websocket: {
			message: (socket, raw) => onMessage(socket, JSON.parse(String(raw))),
			close: onClose,
		},
	});
	return {
		url: `http://127.0.0.1:${server.port}/graphql`,
		stop: () => server.stop(true),
	};
}

const target = (url: string, timeoutMs = 2_000) => ({
	subgraph: 'feed',
	url,
	where: `at ${url}`,
	timeoutMs,
	transport: fetch as never,
});
const request = {
	body: JSON.stringify({ query: 'subscription { ticks }' }),
	headers: new Headers(),
	token: undefined,
	client: undefined,
};
const next = () =>
	JSON.stringify({ id: '1', type: 'next', payload: { data: { ticks: 1 } } });

describe('the ws client', () => {
	test('a subgraph that closes with 4401 before the ack refused the connection', async () => {
		const server = serveWs((socket, message) => {
			if (message.type === 'connection_init')
				socket.close(4401, 'Unauthorized');
		});
		await expect(openWs(target(server.url), request)).rejects.toThrow(
			/refused the connection \(code 4401\)/,
		);
		await server.stop();
	});

	test('a subgraph that closes with 4403 before the ack is a refusal, not a socket age', async () => {
		const server = serveWs((socket, message) => {
			if (message.type === 'connection_init') socket.close(4403, 'Forbidden');
		});
		const failed = await openWs(target(server.url), request).catch(
			(error: unknown) => error,
		);
		expect(failed).toBeInstanceOf(SubgraphError);
		expect(failed).not.toBeInstanceOf(SocketAged);
		expect((failed as Error).message).toMatch(
			/refused the connection \(code 4403\)/,
		);
		await server.stop();
	});

	test('a second connection_ack does not subscribe twice', async () => {
		const subscribes: string[] = [];
		const server = serveWs((socket, message) => {
			if (message.type === 'connection_init') {
				socket.send(JSON.stringify({ type: 'connection_ack' }));
				socket.send(JSON.stringify({ type: 'connection_ack' }));
			}
			if (message.type === 'subscribe') subscribes.push(message.id);
		});
		const upstream = await openWs(target(server.url), request);
		await Bun.sleep(150);
		expect(subscribes).toEqual(['1']);
		await upstream.close();
		await server.stop();
	});

	test('a client too far behind fails the stream past the buffer', async () => {
		let closed = false;
		const server = serveWs(
			(socket, message) => {
				if (message.type === 'connection_init')
					socket.send(JSON.stringify({ type: 'connection_ack' }));
				if (message.type === 'subscribe')
					for (let i = 0; i < 5; i++) socket.send(next());
			},
			() => {
				closed = true;
			},
		);
		const upstream = await openWs(target(server.url), {
			...request,
			maxBuffered: 2,
		});
		await until(() => closed);
		await upstream.next();
		await upstream.next();
		await expect(upstream.next()).rejects.toThrow(/2 results ahead/);
		await server.stop();
	});
});

describe('an opening that is too slow', () => {
	test('an event-stream subgraph that never answers is SUBGRAPH_TIMEOUT', async () => {
		const raw = serveRaw(() => new Promise<Response>(() => {}));
		await using router = over(raw.url, 'sse', 150);
		const seen = await subscribeSse(router, JOINED);
		await seen.done;
		expect(codes(seen.results.at(-1)?.errors)).toContain('SUBGRAPH_TIMEOUT');
		await raw.stop();
	});
});
