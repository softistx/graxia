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
/** Long enough to still be pending when a test acts, short enough to end on its own. */
const PENDING_MS = 800;

let fx: InProcessFixture;
let router: Router;
let allowSockets: () => void;

const subgraphs = () => ({
	users: fx.users,
	products: fx.products,
	reviews: fx.reviews,
});

beforeAll(async () => {
	allowSockets = forbidSockets();
	fx = inProcessFixture();
	router = createRouter({ subgraphs: subgraphs(), onUnexpected: false });
	await router.ready;
});
beforeEach(() => fx.reset());
afterEach(() => fx.reset());
afterAll(async () => {
	await router.dispose();
	await fx.dispose();
	allowSockets();
});

/** The deferred entries of an operation, over all its payloads. */
const deferred = (payloads: Payload[]) =>
	payloads.flatMap((p) => p.body['incremental'] ?? []);

/** The index, in `fx.calls` and `fx.signals`, of the first entity fetch. */
const entityFetch = () =>
	fx.calls.findIndex((c) => c.query.includes('_entities'));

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
		expect(entityFetch()).toBeGreaterThanOrEqual(0);
	});

	test('a client that leaves cancels the pending subgraph fetch', async () => {
		fx.knobs.nameDelayMs = PENDING_MS;
		const controller = new AbortController();
		const response = await router.fetch(
			incrementalRequest(QUERY, format, controller.signal),
		);
		const reader = (response.body as ReadableStream<Uint8Array>).getReader();
		await reader.read(); // the initial payload
		await waitFor(() => entityFetch() >= 0);
		const signal = fx.signals[entityFetch()];
		expect(signal?.aborted).toBe(false);
		await reader.cancel();
		await waitFor(() => signal?.aborted === true);
		expect(signal?.aborted).toBe(true);
	});

	test('dispose past its drain cuts the stream and cancels the fetch', async () => {
		fx.knobs.nameDelayMs = PENDING_MS;
		const own = createRouter({ subgraphs: subgraphs(), onUnexpected: false });
		await own.ready;
		const response = await own.fetch(incrementalRequest(QUERY, format));
		const reader = (response.body as ReadableStream<Uint8Array>).getReader();
		await reader.read(); // the initial payload
		await waitFor(() => entityFetch() >= 0);
		const signal = fx.signals[entityFetch()];
		await own.dispose({ timeout: 50 });
		await waitFor(() => signal?.aborted === true);
		// The stream ends: a closing boundary or `complete`, then done.
		for (;;) if ((await reader.read()).done) break;
		expect(signal?.aborted).toBe(true);
	});

	// `@defer` only moves data in time. Where the router cannot refetch the
	// parent it answers in the initial payload, with the real values.
	describe('where the router cannot refetch the parent', () => {
		const cases: [string, string, unknown][] = [
			[
				'a value type at the top level',
				'{ latestReview { id ... @defer { body } } }',
				{ latestReview: { id: 'r1', body: 'review r1' } },
			],
			[
				'a value type under an entity',
				'{ products { id reviews { id ... @defer { body } } } }',
				{
					products: [
						{
							id: 'p1',
							reviews: [
								{ id: 'r1', body: 'review r1' },
								{ id: 'r2', body: 'review r2' },
							],
						},
						{ id: 'p2', reviews: [{ id: 'r3', body: 'review r3' }] },
						{ id: 'p3', reviews: [{ id: 'r4', body: 'review r4' }] },
					],
				},
			],
			[
				'a named fragment on a value type',
				'{ latestReview { id ...F @defer } } fragment F on Review { body }',
				{ latestReview: { id: 'r1', body: 'review r1' } },
			],
		];
		test.each(cases)(
			'%s is delivered in the initial payload',
			async (_, query, data) => {
				const response = await router.fetch(incrementalRequest(query, format));
				const payloads = await readPayloads(response, format);
				expect(payloads).toHaveLength(1);
				expect(payloads[0]?.body['data']).toEqual(data as object);
				expect(payloads[0]?.body['pending']).toBeUndefined();
			},
		);

		test('a root `@defer` and an entity `@defer` still defer', async () => {
			const response = await router.fetch(
				incrementalRequest('{ ... @defer { latestReview { body } } }', format),
			);
			const payloads = await readPayloads(response, format);
			expect(payloads[0]?.body['data']).toEqual({});
			expect(deferred(payloads)[0]?.data).toEqual({
				latestReview: { body: 'review r1' },
			});
		});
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

test('@stream on a root field is refused by the router before any subgraph call', async () => {
	const response = await router.fetch(
		incrementalRequest(
			'{ products @stream(initialCount: 1) { id } }',
			'multipart',
		),
	);
	const [payload] = await readPayloads(response, 'multipart');
	expect(response.status).toBe(200);
	expect(payload?.body['data']).toBeUndefined();
	expect(payload?.body['errors']).toEqual([
		{
			message:
				'@stream on the root field products is not supported by the router.',
			extensions: {
				code: 'STREAM_ON_ROOT_FIELD_NOT_SUPPORTED',
				fix: 'Put @stream on a list below the root field, or read the root list whole.',
			},
		},
	]);
	expect(fx.calls).toHaveLength(0);
});

describe('@stream on a root field is refused only when it is active in the selected operation', () => {
	const ask = async (
		query: string,
		variables?: Record<string, unknown>,
		operationName?: string,
	) => {
		const response = await router.fetch(
			new Request('http://router.test/graphql', {
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					accept: 'multipart/mixed; deferSpec=20220824, application/json',
				},
				body: JSON.stringify({ query, variables, operationName }),
			}),
		);
		return readPayloads(response, 'multipart');
	};
	const code = (payloads: Payload[]) =>
		(
			payloads[0]?.body['errors'] as
				| { extensions: { code: string } }[]
				| undefined
		)?.[0]?.extensions.code;
	const REFUSED = 'STREAM_ON_ROOT_FIELD_NOT_SUPPORTED';

	test('`if: false` answers', async () => {
		const payloads = await ask('{ products @stream(if: false) { id } }');
		expect(code(payloads)).toBeUndefined();
		expect(payloads[0]?.body['data'].products.length).toBeGreaterThan(0);
	});

	test('`if: $s` answers when s is false and is refused when s is true', async () => {
		const query = 'query($s: Boolean!) { products @stream(if: $s) { id } }';
		expect(code(await ask(query, { s: false }))).toBeUndefined();
		expect(code(await ask(query, { s: true }))).toBe(REFUSED);
	});

	test('a variable default decides when no value is given', async () => {
		expect(
			code(
				await ask(
					'query($s: Boolean = true) { products @stream(if: $s) { id } }',
				),
			),
		).toBe(REFUSED);
		expect(
			code(
				await ask(
					'query($s: Boolean = false) { products @stream(if: $s) { id } }',
				),
			),
		).toBeUndefined();
	});

	test('a `@skip(if: true)` root field answers, a `@include(if: false)` too', async () => {
		for (const directive of ['@skip(if: true)', '@include(if: false)']) {
			const payloads = await ask(
				`{ latestReview { body } products @stream(initialCount: 1) ${directive} { id } }`,
			);
			expect(code(payloads)).toBeUndefined();
		}
	});

	test('a stream in an operation that is not selected is ignored', async () => {
		const query =
			'query A { products @stream(initialCount: 1) { id } } query B { latestReview { body } }';
		expect(code(await ask(query, undefined, 'B'))).toBeUndefined();
		expect(code(await ask(query, undefined, 'A'))).toBe(REFUSED);
	});

	test('a root `@stream` through an inline fragment or a named fragment is refused', async () => {
		expect(
			code(await ask('{ ... { products @stream(initialCount: 1) { id } } }')),
		).toBe(REFUSED);
		expect(
			code(
				await ask(
					'{ ...F } fragment F on Query { products @stream(initialCount: 1) { id } }',
				),
			),
		).toBe(REFUSED);
	});

	test('a skipped fragment spread hides its root `@stream`', async () => {
		expect(
			code(
				await ask(
					'{ latestReview { body } ...F @skip(if: true) } fragment F on Query { products @stream(initialCount: 1) { id } }',
				),
			),
		).toBeUndefined();
	});
});

test('@stream on a root field answers 400 under application/graphql-response+json', async () => {
	const response = await router.fetch(
		new Request('http://router.test/graphql', {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				accept: 'application/graphql-response+json',
			},
			body: JSON.stringify({
				query: '{ products @stream(initialCount: 1) { id } }',
			}),
		}),
	);
	expect(response.status).toBe(400);
	const body = (await response.json()) as {
		errors: { extensions: { code: string } }[];
	};
	expect(body.errors[0]?.extensions.code).toBe(
		'STREAM_ON_ROOT_FIELD_NOT_SUPPORTED',
	);
	expect(fx.calls).toHaveLength(0);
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

async function waitFor(done: () => boolean, ms = 2_000): Promise<void> {
	const end = performance.now() + ms;
	while (!done()) {
		if (performance.now() > end) throw new Error('waitFor timed out');
		await Bun.sleep(10);
	}
}

// Without an incremental `Accept`, an entity `@defer` is refused by core: 200
// under `application/json`, 400 under `application/graphql-response+json`
// (core's guide/incremental.md). A `@defer` the router drops needs no stream.
describe('@defer asked without an incremental Accept', () => {
	const ask = (query: string, accept: string) =>
		router.fetch(
			new Request('http://router.test/graphql', {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept },
				body: JSON.stringify({ query }),
			}),
		);
	const refusal = {
		errors: [
			{
				message:
					'Incremental delivery (@defer, @stream) needs "Accept: multipart/mixed", or "text/event-stream" ranked above JSON.',
				extensions: {
					code: 'INCREMENTAL_NOT_SUPPORTED',
					fix: 'Send "Accept: multipart/mixed", or "text/event-stream" ranked above JSON.',
				},
			},
		],
	};

	test('an entity @defer under application/json is refused with INCREMENTAL_NOT_SUPPORTED', async () => {
		const response = await ask(QUERY, 'application/json');
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual(refusal);
		expect(fx.calls).toHaveLength(0);
	});

	test('an entity @defer under application/graphql-response+json is refused with 400', async () => {
		const response = await ask(QUERY, 'application/graphql-response+json');
		expect(response.status).toBe(400);
		expect(await response.json()).toEqual(refusal);
		expect(fx.calls).toHaveLength(0);
	});

	test('an entity @defer(if: false) answers complete data, with its subgraph fetches', async () => {
		const response = await ask(
			'{ latestReview { body author { id ... @defer(if: false) { name } } } }',
			'application/json',
		);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			data: {
				latestReview: {
					body: 'review r1',
					author: { id: 'u1', name: expect.any(String) },
				},
			},
		});
		expect(fx.calls.length).toBeGreaterThan(1);
		expect(entityFetch()).toBeGreaterThan(-1);
	});

	test('a @defer on value types only answers one complete payload with the real values', async () => {
		const response = await ask(
			'{ latestReview { id ... @defer { body } } }',
			'application/json',
		);
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toStartWith(
			'application/json',
		);
		expect(await response.json()).toEqual({
			data: { latestReview: { id: 'r1', body: 'review r1' } },
		});
		expect(fx.calls.length).toBeGreaterThan(0);
	});
});
