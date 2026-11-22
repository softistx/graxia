import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { closedUrl, serveRaw } from './fixtures.test-util';
import { createRouter } from './index';
import { subscribeSse } from './subscriptions.client-util';
import { startFeed, startStack } from './subscriptions.test-util';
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
