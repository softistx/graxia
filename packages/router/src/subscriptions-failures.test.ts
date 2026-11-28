import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from 'bun:test';
import { serveRaw } from './fixtures.test-util';
import { createRouter, defineRouterPlugin } from './index';
import { startFeed, startStack } from './subscriptions.test-util';
import { subscribeSse } from './subscriptions-client.test-util';
import { until } from './supergraph/versions.test-util';

type Stack = Awaited<ReturnType<typeof startStack>>;
const JOINED = 'subscription { userJoined { id name } }';

let stack: Stack;
beforeAll(async () => {
	stack = await startStack();
});
beforeEach(() => {
	stack.feed.reset();
	stack.knobs.nameFails = false;
});
afterAll(() => stack.stop());

const UPSTREAMS = ['sse', 'ws'] as const;

describe.each(UPSTREAMS)('a %s upstream, mid-stream', (upstream) => {
	function routerOver(plugins: object[] = [], url?: string) {
		return createRouter({
			supergraph: stack.sdl,
			subgraphs: { feed: { subscriptions: upstream, ...(url && { url }) } },
			plugins: plugins as never,
			onUnexpected: false,
			maskErrors: false,
		});
	}

	test('another subgraph failing for one event leaves the stream open for the next', async () => {
		await using router = routerOver();
		const seen = await subscribeSse(router, JOINED);
		await until(() => stack.feed.open() === 1);
		stack.feed.push('u1');
		await seen.events(1);
		stack.knobs.nameFails = true;
		stack.feed.push('u2');
		await seen.events(2);
		stack.knobs.nameFails = false;
		stack.feed.push('u1');
		await seen.events(3);
		expect(seen.results[0]).toEqual({
			data: { userJoined: { id: 'u1', name: 'Ada' } },
		});
		expect(seen.results[1]?.data?.userJoined?.id).toBe('u2');
		expect(seen.results[1]?.data?.userJoined?.name).toBeNull();
		expect(seen.results[1]?.errors?.[0]?.path).toEqual(['userJoined', 'name']);
		expect(seen.results[1]?.errors?.[0]?.extensions?.subgraph).toBe('users');
		expect(seen.results[2]).toEqual({
			data: { userJoined: { id: 'u1', name: 'Ada' } },
		});
		expect(stack.feed.open()).toBe(1);
		await seen.leave();
		await until(() => stack.feed.log.includes('closed'));
	});

	test('onSubgraphError with setResult answers in the middle of a stream, then the stream ends', async () => {
		const failures: string[] = [];
		const plugin = defineRouterPlugin({
			name: 'fallback',
			onSubgraphError: ({ subgraph, error, setResult }) => {
				failures.push(`${subgraph} ${error.code}`);
				setResult({ data: { userJoined: { id: 'fallback' } } });
			},
		});
		// A feed of its own whose socket or stream ends without completing, after one event.
		const feed = startFeed();
		const raw = serveRaw(
			() =>
				new Response(
					'event: next\ndata: {"data":{"userJoined":{"id":"u1"}}}\n\n',
					{ headers: { 'content-type': 'text/event-stream' } },
				),
		);
		await using router = routerOver(
			[plugin],
			upstream === 'sse' ? raw.url : feed.url,
		);
		const seen = await subscribeSse(
			router,
			'subscription { userJoined { id } }',
		);
		if (upstream === 'ws') {
			await until(() => feed.open() === 1);
			feed.push('u1');
			await seen.events(1);
			await feed.stop();
		}
		await seen.done;
		await raw.stop();
		if (upstream === 'sse') await feed.stop();
		expect(failures).toEqual(['feed SUBGRAPH_UNAVAILABLE']);
		expect(seen.results.map((r) => r.data?.userJoined?.id)).toEqual([
			'u1',
			'fallback',
		]);
		expect(seen.results.at(-1)?.errors).toBeUndefined();
	});
});
