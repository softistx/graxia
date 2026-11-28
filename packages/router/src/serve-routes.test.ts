import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { GraxiaConfigError } from '@softistx/graxia';
import { createRouter } from './create-router';
import { bodyOf, rpc } from './mcp/fixtures.test-util';
import { routerMcp } from './mcp/router-mcp';
import { startStack } from './subscriptions.test-util';
import { subscribeWs } from './subscriptions-client.test-util';
import { until } from './supergraph/versions.test-util';

type Stack = Awaited<ReturnType<typeof startStack>>;
let stack: Stack;
beforeAll(async () => {
	stack = await startStack();
});
afterAll(() => stack.stop());

const JOINED = 'subscription { userJoined { id name } }';

describe('serve({ routes })', () => {
	test('one port serves /graphql over HTTP and WebSocket, and /mcp', async () => {
		const router = createRouter({
			supergraph: stack.sdl,
			onUnexpected: false,
			health: true,
		});
		const mcp = routerMcp(router, { name: 'stack' });
		const server = router.serve({
			hostname: '127.0.0.1',
			port: 0,
			routes: {
				'/mcp': (request, bun) => mcp.fetch(request, { server: bun }),
			},
		});
		try {
			const base = `127.0.0.1:${server.port}`;
			// A subscription over graphql-transport-ws on the same port.
			const seen = await subscribeWs(`ws://${base}/graphql`, JOINED);
			await until(() => stack.feed.open() === 1);
			stack.feed.push('u1');
			await seen.events(1);
			expect(seen.results).toEqual([
				{ data: { userJoined: { id: 'u1', name: 'Ada' } } },
			]);
			await seen.leave();
			// A plain POST to /graphql.
			const http = await fetch(`http://${base}/graphql`, {
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					'x-graphql-client': 'test',
				},
				body: JSON.stringify({ query: '{ __typename }' }),
			});
			expect(http.status).toBe(200);
			// An MCP call on the same port.
			const call = await fetch(`http://${base}/mcp`, {
				method: 'POST',
				headers: Object.fromEntries(rpc('tools/list').headers),
				body: JSON.stringify({
					jsonrpc: '2.0',
					id: 1,
					method: 'tools/call',
					params: {
						name: 'graphql_query',
						arguments: { query: '{ __typename }' },
					},
				}),
			});
			expect(call.status).toBe(200);
			expect(
				(await bodyOf(call)).result.structuredContent.data.__typename,
			).toBe('Query');
			// The probes still answer.
			expect((await fetch(`http://${base}/healthz`)).status).toBe(200);
		} finally {
			await router.dispose();
		}
	});

	test('a method map and a static Response are mounted too', async () => {
		await using router = createRouter({
			supergraph: stack.sdl,
			onUnexpected: false,
		});
		const server = router.serve({
			hostname: '127.0.0.1',
			port: 0,
			routes: {
				'/ping': { GET: () => new Response('pong') },
				'/version': new Response('1'),
			},
		});
		const base = `http://127.0.0.1:${server.port}`;
		expect(await (await fetch(`${base}/ping`)).text()).toBe('pong');
		expect(await (await fetch(`${base}/version`)).text()).toBe('1');
	});

	test('refuses a route on the path of the router, before listening', async () => {
		await using router = createRouter({
			supergraph: stack.sdl,
			onUnexpected: false,
			health: { livePath: '/live' },
		});
		const handler = () => new Response('x');
		for (const path of ['/graphql', '/live', '/readyz', '/*', '/:name']) {
			expect(() =>
				router.serve({ port: 0, routes: { [path]: handler } }),
			).toThrow(GraxiaConfigError);
		}
		expect(() =>
			router.serve({ port: 0, routes: { '/graphql': handler } }),
		).toThrow(/serve\.routes: "\/graphql" is a path of the router/);
	});

	test('the router path option moves the reserved path', async () => {
		await using router = createRouter({
			supergraph: stack.sdl,
			onUnexpected: false,
			path: '/api',
		});
		expect(() =>
			router.serve({ port: 0, routes: { '/api': () => new Response('x') } }),
		).toThrow(GraxiaConfigError);
		const server = router.serve({
			hostname: '127.0.0.1',
			port: 0,
			routes: { '/graphql': () => new Response('mine') },
		});
		expect(
			await (await fetch(`http://127.0.0.1:${server.port}/graphql`)).text(),
		).toBe('mine');
	});
});
