import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from 'bun:test';
import { createRouter, type Router } from './create-router';
import {
	ACCEPT,
	incrementalRequest,
	type Payload,
	readPayloads,
} from './defer.test-util';
import {
	forbidSockets,
	type InProcessFixture,
	inProcessFixture,
} from './in-process.test-util';

// `@defer` across an entity boundary: the author's name is another subgraph's entity fetch.
const QUERY = '{ latestReview { body author { id ... @defer { name } } } }';
const SLOW_MS = 250;

let fx: InProcessFixture;
let router: Router;
let allowSockets: () => void;

beforeAll(async () => {
	allowSockets = forbidSockets();
	fx = inProcessFixture();
	router = createRouter({
		subgraphs: { users: fx.users, products: fx.products, reviews: fx.reviews },
		onUnexpected: false,
	});
	await router.ready;
});
beforeEach(() => fx.reset());
afterEach(() => fx.reset());
afterAll(async () => {
	await router.dispose();
	await fx.dispose();
	allowSockets();
});

/** The data an operation delivered, initial and deferred merged by hand. */
const deferred = (payloads: Payload[]) =>
	payloads.flatMap((p) => p.body['incremental'] ?? []);

describe.each(['multipart', 'sse'] as const)('@defer over %s', (format) => {
	test('the initial payload leaves before the slow entity fetch ends', async () => {
		fx.knobs.nameDelayMs = SLOW_MS;
		const start = performance.now();
		const response = await router.fetch(incrementalRequest(QUERY, format));
		expect(response.status).toBe(200);
		const payloads = await readPayloads(response, format, start);
		const [initial, ...rest] = payloads;
		expect(initial?.body['data']).toEqual({
			latestReview: { body: 'review r1', author: { id: 'u1' } },
		});
		expect(initial?.body['hasNext']).toBe(true);
		expect(initial?.at).toBeLessThan(SLOW_MS);
		expect(rest.at(-1)?.at).toBeGreaterThanOrEqual(SLOW_MS - 20);
		expect(deferred(payloads)[0]?.data).toEqual({ name: 'Ada' });
		expect(payloads.at(-1)?.body['hasNext']).toBe(false);
		// The name came from an entity fetch to the users subgraph.
		expect(
			fx.calls.some(
				(c) => c.subgraph === 'users' && c.query.includes('_entities'),
			),
		).toBe(true);
	});

	test('a client that leaves cancels the pending subgraph fetch', async () => {
		fx.knobs.nameDelayMs = 5_000;
		const controller = new AbortController();
		const response = await router.fetch(
			incrementalRequest(QUERY, format, controller.signal),
		);
		const reader = (response.body as ReadableStream<Uint8Array>).getReader();
		await reader.read(); // the initial payload
		const users = () =>
			fx.calls.length > 0 ? fx.signals.slice(-1)[0] : undefined;
		await waitFor(() => fx.calls.some((c) => c.query.includes('_entities')));
		expect(users()?.aborted).toBe(false);
		await reader.cancel();
		await waitFor(() => fx.signals.at(-1)?.aborted === true);
		expect(fx.signals.at(-1)?.aborted).toBe(true);
	});
});

test('@stream on a list below a root field delivers it item by item', async () => {
	const response = await router.fetch(
		incrementalRequest(
			'{ products { id reviews @stream(initialCount: 1) { id } } }',
			'multipart',
		),
	);
	const payloads = await readPayloads(response, 'multipart');
	const first = payloads[0]?.body['data'].products[0];
	expect(first.reviews).toEqual([{ id: 'r1' }]);
	const items = deferred(payloads).flatMap((entry) => entry.items ?? []);
	expect(items).toEqual([{ id: 'r2' }]);
	expect(payloads.at(-1)?.body['hasNext']).toBe(false);
});

test('@stream on a root field reaches the subgraph, which refuses it', async () => {
	const response = await router.fetch(
		incrementalRequest(
			'{ products @stream(initialCount: 1) { id } }',
			'multipart',
		),
	);
	const body = (await response.json()) as {
		errors: { extensions: { code: string } }[];
	};
	expect(body.errors[0]?.extensions.code).toBe('INCREMENTAL_NOT_SUPPORTED');
});

test('plain JSON still answers an operation with no @defer', async () => {
	const response = await router.fetch(
		new Request('http://router.test/graphql', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ query: '{ latestReview { body } }' }),
		}),
	);
	expect(await response.json()).toEqual({
		data: { latestReview: { body: 'review r1' } },
	});
});

describe('the formats', () => {
	test('both are offered', () => {
		expect(Object.keys(ACCEPT)).toEqual(['multipart', 'sse']);
	});
});

async function waitFor(done: () => boolean, ms = 2_000): Promise<void> {
	const end = performance.now() + ms;
	while (!done()) {
		if (performance.now() > end) throw new Error('waitFor timed out');
		await Bun.sleep(10);
	}
}
