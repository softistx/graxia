import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from 'bun:test';
import { createRouter, defineRouterPlugin } from './index';
import { KEY, startStack } from './subscriptions.test-util';
import {
	type Seen,
	subscribeSse,
	subscribeWs,
} from './subscriptions-client.test-util';
import { until } from './supergraph/versions.test-util';

type Stack = Awaited<ReturnType<typeof startStack>>;
const JOINED = 'subscription { userJoined { id name } }';

let stack: Stack;
beforeAll(async () => {
	stack = await startStack();
});
beforeEach(() => stack.feed.reset());
afterAll(() => stack.stop());

/** A router over the stack whose feed is reached over `upstream`, and its clients. */
async function routerOver(upstream: 'sse' | 'ws', extra: object = {}) {
	const router = createRouter({
		supergraph: stack.sdl,
		subgraphs: { feed: { subscriptions: upstream } },
		onUnexpected: false,
		...extra,
	});
	const server = router.serve({ hostname: '127.0.0.1', port: 0 });
	const url = `ws://127.0.0.1:${server.port}/graphql`;
	return {
		router,
		sse: (query: string) => subscribeSse(router, query),
		ws: (query: string) => subscribeWs(url, query),
		[Symbol.asyncDispose]: () => router.dispose(),
	};
}

const CLIENTS = ['sse', 'ws'] as const;

describe.each(CLIENTS)('a %s upstream', (upstream) => {
	describe.each(CLIENTS)('to a %s client', (client) => {
		const open = async (r: Awaited<ReturnType<typeof routerOver>>) => {
			const seen: Seen = await r[client](JOINED);
			await until(() => stack.feed.open() === 1);
			return seen;
		};

		test('each event is answered with the field of another subgraph resolved', async () => {
			await using r = await routerOver(upstream);
			const seen = await open(r);
			stack.feed.push('u1');
			stack.feed.push('u2');
			await seen.events(2);
			expect(seen.results).toEqual([
				{ data: { userJoined: { id: 'u1', name: 'Ada' } } },
				{ data: { userJoined: { id: 'u2', name: 'Grace' } } },
			]);
			await seen.leave();
		});

		test('the upstream completing completes the client and closes the upstream', async () => {
			await using r = await routerOver(upstream);
			const seen = await open(r);
			stack.feed.push('u1');
			await seen.events(1);
			stack.feed.end();
			await seen.done;
			expect(seen.results).toHaveLength(1);
			await until(() => stack.feed.log.includes('closed'));
		});

		test('an upstream error reaches the client and ends the stream', async () => {
			await using r = await routerOver(upstream);
			const seen = await open(r);
			stack.feed.fail('the feed database is down');
			await seen.done;
			const last = seen.results.at(-1);
			expect(last?.errors?.length).toBeGreaterThan(0);
		});

		test('a client leaving closes the upstream', async () => {
			await using r = await routerOver(upstream);
			const seen = await open(r);
			stack.feed.push('u1');
			await seen.events(1);
			await seen.leave();
			await until(() => stack.feed.log.includes('closed'));
			expect(stack.feed.open()).toBe(0);
		});

		test('dispose closes the upstream', async () => {
			const r = await routerOver(upstream);
			await open(r);
			await r.router.dispose();
			await until(() => stack.feed.log.includes('closed'));
		});
	});

	test('an upstream error is masked in production', async () => {
		const before = process.env['NODE_ENV'];
		process.env['NODE_ENV'] = 'production';
		let r: Awaited<ReturnType<typeof routerOver>>;
		try {
			r = await routerOver(upstream);
		} finally {
			if (before === undefined) delete process.env['NODE_ENV'];
			else process.env['NODE_ENV'] = before;
		}
		await using _ = r;
		const seen = await r.sse(JOINED);
		await until(() => stack.feed.open() === 1);
		stack.feed.fail('the feed database is down at db-7');
		await seen.done;
		expect(JSON.stringify(seen.results)).not.toContain('db-7');
		expect(seen.results.at(-1)?.errors?.length).toBeGreaterThan(0);
	});

	test('an upstream error shows on an unmasked router, so the masking above is real', async () => {
		await using r = await routerOver(upstream, { maskErrors: false });
		const seen = await r.sse(JOINED);
		await until(() => stack.feed.open() === 1);
		stack.feed.fail('the feed database is down at db-7');
		await seen.done;
		expect(JSON.stringify(seen.results)).toContain('db-7');
	});

	test('a hook that throws on an event closes the upstream and runs the afters', async () => {
		const seen: string[] = [];
		const plugin = defineRouterPlugin({
			name: 'throws',
			onSubgraphRequest: () => () => {
				seen.push('after');
			},
			onSubgraphResponse: () => {
				throw new Error('hook failed');
			},
		});
		await using r = await routerOver(upstream, { plugins: [plugin] });
		const sub = await r.sse(JOINED);
		await until(() => stack.feed.open() === 1);
		stack.feed.push('u1');
		await sub.done;
		await until(() => stack.feed.log.includes('closed'));
		await until(() => seen.includes('after'));
		expect(stack.feed.open()).toBe(0);
	});

	test('a subscription that ends by itself completes', async () => {
		await using r = await routerOver(upstream);
		const seen = await r.sse('subscription { ticks }');
		await seen.done;
		expect(seen.results.map((x) => x.data)).toEqual([
			{ ticks: 1 },
			{ ticks: 2 },
			{ ticks: 3 },
		]);
		await until(() => stack.feed.log.includes('closed'));
	});

	test('the plugin phases run once at the opening and for each event', async () => {
		const seen: string[] = [];
		const plugin = defineRouterPlugin({
			name: 'seen',
			onSubgraphRequest: ({ subgraph, operationType, transport }) => {
				seen.push(`request ${subgraph} ${operationType} ${transport}`);
				return () => {
					seen.push('after');
				};
			},
			onSubgraphResponse: ({ subgraph }) => {
				seen.push(`response ${subgraph}`);
			},
		});
		await using r = await routerOver(upstream, { plugins: [plugin] });
		const sub = await r.sse('subscription { userJoined { id } }');
		await until(() => stack.feed.open() === 1);
		stack.feed.push('u1');
		stack.feed.push('u2');
		await sub.events(2);
		await sub.leave();
		await until(() => seen.includes('after'));
		expect(seen).toEqual([
			`request feed subscription ${upstream}`,
			'response feed',
			'response feed',
			'after',
		]);
	});
});

describe('the router token', () => {
	let signed: Stack;
	beforeAll(async () => {
		signed = await startStack(true);
	});
	beforeEach(() => signed.feed.reset());
	afterAll(() => signed.stop());

	const signedRouter = (upstream: 'sse' | 'ws', keys: typeof KEY | undefined) =>
		createRouter({
			supergraph: signed.sdl,
			subgraphs: { feed: { subscriptions: upstream } },
			...(keys ? { keys } : {}),
			onUnexpected: false,
		});

	test('travels in the header of a server-sent events upstream', async () => {
		await using router = signedRouter('sse', KEY);
		const seen = await subscribeSse(router, JOINED);
		await until(() => signed.feed.open() === 1);
		signed.feed.push('u1');
		await seen.events(1);
		expect(seen.results[0]?.data?.userJoined?.id).toBe('u1');
		expect(
			signed.feed.headers.some((h) => h.has('x-graxia-subgraph-token')),
		).toBe(true);
		await seen.leave();
	});

	test('travels in the connection_init payload of a ws upstream, not in the upgrade', async () => {
		await using router = signedRouter('ws', KEY);
		const server = router.serve({ hostname: '127.0.0.1', port: 0 });
		const seen = await subscribeWs(
			`ws://127.0.0.1:${server.port}/graphql`,
			JOINED,
		);
		await until(() => signed.feed.open() === 1);
		signed.feed.push('u1');
		await seen.events(1);
		expect(seen.results[0]?.data?.userJoined?.id).toBe('u1');
		expect(signed.feed.params[0]).toMatchObject({
			graxiaSubgraphToken: expect.any(String),
		});
		expect(
			signed.feed.headers.some((h) => h.has('x-graxia-subgraph-token')),
		).toBe(false);
		await seen.leave();
	});

	test('bindSocketOperation: a v3 token opens the subscription and carries its digest', async () => {
		await using router = createRouter({
			supergraph: signed.sdl,
			subgraphs: { feed: { subscriptions: 'ws' } },
			keys: KEY,
			signing: { bindSocketOperation: true },
			onUnexpected: false,
		});
		const server = router.serve({ hostname: '127.0.0.1', port: 0 });
		// A named operation with a variable: the subgraph's digest of the
		// payload it receives must equal the router's.
		const seen = await subscribeWs(
			`ws://127.0.0.1:${server.port}/graphql`,
			'subscription Joined($withName: Boolean!) { userJoined { id name @include(if: $withName) } }',
			{ operationName: 'Joined', variables: { withName: true } },
		);
		await until(() => signed.feed.open() === 1);
		signed.feed.push('u1');
		await seen.events(1);
		expect(seen.results[0]?.errors).toBeUndefined();
		expect(seen.results[0]?.data?.userJoined?.id).toBe('u1');
		expect(
			(signed.feed.params[0] as { graxiaSubgraphToken: string })
				.graxiaSubgraphToken,
		).toStartWith('v3.');
		await seen.leave();
	});

	test.each(['sse', 'ws'] as const)(
		'a %s upstream refuses a router without a key',
		async (upstream) => {
			await using router = signedRouter(upstream, undefined);
			const seen = await subscribeSse(router, JOINED);
			await seen.done;
			expect(seen.results.at(-1)?.errors?.length).toBeGreaterThan(0);
			expect(signed.feed.log).not.toContain('open');
		},
	);
});

describe('a subscription that reaches the age limit of its subgraph', () => {
	let aging: Stack;
	beforeAll(async () => {
		aging = await startStack(true, 1);
	});
	beforeEach(() => aging.feed.reset());
	afterAll(() => aging.stop());

	/** The tokens the feed received, one per connection (a ws payload or an sse request). */
	const tokens = (upstream: 'sse' | 'ws') =>
		upstream === 'ws'
			? aging.feed.params.map(
					(p) => (p as { graxiaSubgraphToken?: string }).graxiaSubgraphToken,
				)
			: aging.feed.headers
					.map((h) => h.get('x-graxia-subgraph-token'))
					.filter((token) => token !== null);

	test.each(['ws', 'sse'] as const)(
		'a %s upstream is reopened with a new token and the stream goes on',
		async (upstream) => {
			// The token lives 1 s and the socket 1 s: both are past before the second event.
			await using router = createRouter({
				supergraph: aging.sdl,
				subgraphs: { feed: { subscriptions: upstream } },
				keys: KEY,
				signing: { ttlSeconds: 1 },
				onUnexpected: false,
			});
			const seen = await subscribeSse(router, JOINED);
			await until(() => aging.feed.open() === 1);
			aging.feed.push('u1');
			await seen.events(1);
			await Bun.sleep(1_500);
			await until(
				() =>
					aging.feed.open() === 1 &&
					aging.feed.log.filter((line) => line === 'open').length === 2,
				5_000,
			);
			aging.feed.push('u2');
			await seen.events(2);
			expect(seen.results.map((r) => r.data?.userJoined?.id)).toEqual([
				'u1',
				'u2',
			]);
			const sent = tokens(upstream);
			expect(sent).toHaveLength(2);
			expect(sent[0]).not.toEqual(sent[1]);
			await seen.leave();
		},
		15_000,
	);

	test.each(['ws', 'sse'] as const)(
		'a %s upstream runs the after-hooks of each connection once: two connections, two runs',
		async (upstream) => {
			const afters: string[] = [];
			const plugin = defineRouterPlugin({
				name: 'afters',
				onSubgraphRequest: () => () => {
					afters.push('after');
				},
			});
			await using router = createRouter({
				supergraph: aging.sdl,
				subgraphs: { feed: { subscriptions: upstream } },
				keys: KEY,
				signing: { ttlSeconds: 1 },
				plugins: [plugin],
				onUnexpected: false,
			});
			const seen = await subscribeSse(router, JOINED);
			await until(() => aging.feed.open() === 1);
			await Bun.sleep(1_500);
			await until(
				() => aging.feed.log.filter((line) => line === 'open').length === 2,
				5_000,
			);
			expect(afters).toHaveLength(1);
			await seen.leave();
			await until(() => afters.length === 2);
			await Bun.sleep(200);
			expect(afters).toHaveLength(2);
		},
		15_000,
	);

	test.each(['ws', 'sse'] as const)(
		'a %s upstream gives the hooks of a reopening a fresh signal',
		async (upstream) => {
			const signals: AbortSignal[] = [];
			const plugin = defineRouterPlugin({
				name: 'watch',
				onSubgraphRequest: ({ signal }) => {
					signals.push(signal);
				},
			});
			await using router = createRouter({
				supergraph: aging.sdl,
				subgraphs: { feed: { subscriptions: upstream } },
				keys: KEY,
				signing: { ttlSeconds: 1 },
				plugins: [plugin],
				onUnexpected: false,
			});
			const seen = await subscribeSse(router, JOINED);
			await until(() => aging.feed.open() === 1);
			await Bun.sleep(1_500);
			await until(
				() =>
					aging.feed.open() === 1 &&
					aging.feed.log.filter((line) => line === 'open').length === 2,
				5_000,
			);
			expect(signals).toHaveLength(2);
			expect(signals[0]?.aborted).toBe(true);
			expect(signals[1]?.aborted).toBe(false);
			await seen.leave();
		},
		15_000,
	);
});
