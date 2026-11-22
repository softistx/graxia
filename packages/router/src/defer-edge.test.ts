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
import { incrementalRequest, readPayloads } from './defer.test-util';
import {
	forbidSockets,
	type InProcessFixture,
	inProcessFixture,
} from './in-process.test-util';

// `@defer` across an entity boundary: the author's name is another subgraph's entity fetch.
const QUERY = '{ latestReview { body author { id ... @defer { name } } } }';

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

describe('the edge applies to a deferred operation', () => {
	test('a limit refuses it before any subgraph call', async () => {
		await using own = ownRouter({ limits: { depth: 2 } });
		await own.router.ready;
		const before = fx.calls.length;
		const response = await own.router.fetch(
			incrementalRequest(
				'{ products { reviews { author { id ... @defer { name } } } } }',
				'multipart',
			),
		);
		expect(JSON.stringify(await readPayloads(response, 'multipart'))).toContain(
			'depth',
		);
		expect(fx.calls).toHaveLength(before);
	});

	test('the cost limit refuses it before any subgraph call', async () => {
		await using own = ownRouter({
			limits: { cost: { max: 5, defaultListSize: 10 } },
		});
		await own.router.ready;
		const before = fx.calls.length;
		const response = await own.router.fetch(
			incrementalRequest(
				'{ products { reviews { author { id ... @defer { name } } } } }',
				'multipart',
			),
		);
		expect(JSON.stringify(await readPayloads(response, 'multipart'))).toContain(
			'cost',
		);
		expect(fx.calls).toHaveLength(before);
	});

	test('a GET without the CSRF header is refused', async () => {
		const url = `http://router.test/graphql?query=${encodeURIComponent(QUERY)}`;
		const response = await router.fetch(
			new Request(url, {
				headers: {
					accept: 'multipart/mixed;deferSpec=20220824, application/json',
				},
			}),
		);
		expect(response.status).toBeGreaterThanOrEqual(400);
		expect(fx.calls).toHaveLength(0);
	});

	test('in production a failing deferred part is masked', async () => {
		fx.knobs.nameFails = true;
		const before = process.env['NODE_ENV'];
		process.env['NODE_ENV'] = 'production';
		let own: Router;
		try {
			own = createRouter({ subgraphs: subgraphs(), onUnexpected: false });
		} finally {
			if (before === undefined) delete process.env['NODE_ENV'];
			else process.env['NODE_ENV'] = before;
		}
		try {
			await own.ready;
			const response = await own.fetch(incrementalRequest(QUERY, 'multipart'));
			const payloads = await readPayloads(response, 'multipart');
			const text = JSON.stringify(payloads.map((p) => p.body));
			expect(text).toContain('Unexpected error.');
			expect(text).not.toContain('db-7');
			expect(text).not.toContain('name store failed');
		} finally {
			await own.dispose();
		}
	});
});

/** A router with more options over the same subgraphs, and its cleanup. */
function ownRouter(options: Record<string, unknown>) {
	const own = createRouter({
		subgraphs: subgraphs(),
		onUnexpected: false,
		...options,
	});
	return { router: own, [Symbol.asyncDispose]: () => own.dispose() };
}
