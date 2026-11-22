import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from 'bun:test';
import { createTelemetry, memoryExporter } from '@softistx/telemetry';
import { createRouter } from '../create-router';
import { startStack } from '../subscriptions.test-util';
import {
	type Seen,
	subscribeSse,
	subscribeWs,
} from '../subscriptions-client.test-util';
import { until } from '../supergraph/versions.test-util';

type Stack = Awaited<ReturnType<typeof startStack>>;
const JOINED = 'subscription { userJoined { id name } }';

let stack: Stack;
beforeAll(async () => {
	stack = await startStack();
});
beforeEach(() => stack.feed.reset());
afterAll(() => stack.stop());

describe.each(['sse', 'ws'] as const)('a %s upstream', (upstream) => {
	test('the feed receives a traceparent that names the call span', async () => {
		const exporter = memoryExporter();
		const instance = createTelemetry('router-test', {
			batch: 1,
			exporters: [exporter],
		});
		const router = createRouter({
			supergraph: stack.sdl,
			subgraphs: { feed: { subscriptions: upstream } },
			telemetry: { instance },
			onUnexpected: false,
		});
		const server = router.serve({ hostname: '127.0.0.1', port: 0 });
		try {
			const seen: Seen =
				upstream === 'sse'
					? await subscribeSse(router, JOINED)
					: await subscribeWs(`ws://127.0.0.1:${server.port}/graphql`, JOINED);
			await until(() => stack.feed.open() === 1);
			stack.feed.push('u1');
			await seen.events(1);
			await seen.leave();
			await until(() => stack.feed.log.includes('closed'));
			await Bun.sleep(50);
			await instance.flush();
			const calls = exporter.spans.filter(
				(s) => s.name === 'graphql.subgraph.request',
			);
			const feedCall = calls.find(
				(s) => s.attributes['graxia.subgraph.name'] === 'feed',
			);
			expect(feedCall).toBeDefined();
			const header = stack.feed.headers
				.map((h) => h.get('traceparent'))
				.find((value) => value !== null);
			expect(header).toBe(
				`00-${feedCall?.context.traceId}-${feedCall?.context.spanId}-01`,
			);
		} finally {
			await router.dispose();
		}
	});
});
