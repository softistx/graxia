import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from 'bun:test';
import { errorHarness } from './errors.test-util';
import { closedUrl, type Fixture, startFixture } from './fixtures.test-util';

let fx: Fixture;
const { routerWith, inProduction, brokenUsers, stop } = errorHarness(() => fx);

beforeAll(async () => {
	fx = await startFixture();
});
beforeEach(() => fx.reset());
afterAll(async () => {
	await stop();
	await fx.stop();
});

const ME = '{ me { name } }';

describe('errors a subgraph returns', () => {
	test('they reach the client with their code, their path and the subgraph', async () => {
		await using at = routerWith();
		const result = await at.router.execute({
			document: '{ missing me { name } }',
		});
		expect(result.data).toEqual({ missing: null, me: { name: 'Ada' } });
		expect(result.errors).toHaveLength(1);
		expect(result.errors?.[0]?.message).toBe('No such thing.');
		expect(result.errors?.[0]?.path).toEqual(['missing']);
		expect(result.errors?.[0]?.extensions).toEqual({
			code: 'NOT_FOUND',
			fix: 'Ask for another.',
			subgraph: 'users',
		});
		expect(at.unexpected).toEqual([]);
	});

	test('in production they keep their code and lose the subgraph name', async () => {
		await using at = inProduction();
		const result = await at.router.execute({ document: '{ missing }' });
		expect(result.errors?.[0]?.extensions).toEqual({
			code: 'NOT_FOUND',
			fix: 'Ask for another.',
		});
	});

	test('what the subgraph masked stays masked', async () => {
		await using at = routerWith();
		const result = await at.router.execute({ document: '{ crash }' });
		expect(result.errors?.[0]?.message).toBe('Unexpected error.');
		expect(result.errors?.[0]?.extensions?.['code']).toBe(
			'INTERNAL_SERVER_ERROR',
		);
		expect(JSON.stringify(result)).not.toContain('database');
	});
});

describe('a call that fails', () => {
	test('SUBGRAPH_UNAVAILABLE when nothing listens, the other subgraphs still answer', async () => {
		await using at = routerWith({
			subgraphs: { users: { url: await closedUrl() } },
		});
		const result = await at.router.execute({
			document: '{ latestReview { body author { id name } } }',
		});
		expect(result.data).toEqual({
			latestReview: { body: 'review r1', author: { id: 'u1', name: null } },
		});
		expect(result.errors).toHaveLength(1);
		const [error] = result.errors ?? [];
		expect(error?.message).toStartWith(
			'The users subgraph could not be reached at http://127.0.0.1:',
		);
		expect(error?.path).toEqual(['latestReview', 'author', 'name']);
		expect(error?.extensions).toEqual({
			code: 'SUBGRAPH_UNAVAILABLE',
			subgraph: 'users',
			fix: expect.stringContaining('is running'),
		});
		expect(at.unexpected).toEqual([]);
	});

	test('SUBGRAPH_UNAVAILABLE when a proxy answers 503', async () => {
		await using at = routerWith(
			brokenUsers(() => new Response('upstream down', { status: 503 })),
		);
		const result = await at.router.execute({ document: ME });
		expect(result.data).toEqual({ me: null });
		expect(result.errors?.[0]?.extensions).toMatchObject({
			code: 'SUBGRAPH_UNAVAILABLE',
			subgraph: 'users',
			status: 503,
		});
	});

	test('SUBGRAPH_TIMEOUT past the subgraph timeout, and the call is aborted', async () => {
		fx.knobs.slowMs = 300;
		await using at = routerWith({ subgraphs: { users: { timeoutMs: 40 } } });
		const started = performance.now();
		const result = await at.router.execute({ document: '{ slow }' });
		expect(performance.now() - started).toBeLessThan(250);
		expect(result.data).toEqual({ slow: null });
		expect(result.errors?.[0]?.message).toBe(
			'The users subgraph did not answer within 40 ms.',
		);
		expect(result.errors?.[0]?.extensions).toEqual({
			code: 'SUBGRAPH_TIMEOUT',
			subgraph: 'users',
			fix: expect.stringContaining('subgraphTimeoutMs'),
		});
	});

	test('subgraphTimeoutMs is the timeout of every subgraph', async () => {
		fx.knobs.slowMs = 300;
		await using at = routerWith({ subgraphTimeoutMs: 40 });
		const result = await at.router.execute({ document: '{ slow }' });
		expect(result.errors?.[0]?.extensions?.['code']).toBe('SUBGRAPH_TIMEOUT');
	});

	test.each([
		[
			'a page that is not JSON',
			() => new Response('<html>hello</html>', { status: 200 }),
			200,
		],
		[
			'JSON that is not a GraphQL response',
			() => Response.json({ ok: true }),
			200,
		],
		[
			'a 500 without a GraphQL body',
			() => new Response('boom', { status: 500 }),
			500,
		],
		[
			'a 404 from the wrong path',
			() => Response.json({ error: 'not found' }, { status: 404 }),
			404,
		],
	])('SUBGRAPH_BAD_RESPONSE for %s', async (_, respond, status) => {
		await using at = routerWith(brokenUsers(respond));
		const result = await at.router.execute({ document: ME });
		expect(result.data).toEqual({ me: null });
		expect(result.errors?.[0]?.message).toBe(
			`The users subgraph answered ${status} with a body that is not a GraphQL response.`,
		);
		expect(result.errors?.[0]?.extensions).toEqual({
			code: 'SUBGRAPH_BAD_RESPONSE',
			subgraph: 'users',
			status,
			fix: expect.stringContaining('GraphQL endpoint'),
		});
	});

	test('a GraphQL body is read whatever its status', async () => {
		const refusal = {
			errors: [
				{ message: 'Sign in.', extensions: { code: 'UNAUTHENTICATED' } },
			],
		};
		await using at = routerWith(
			brokenUsers(() => Response.json(refusal, { status: 401 })),
		);
		const result = await at.router.execute({ document: ME });
		expect(result.errors?.[0]?.message).toBe('Sign in.');
		expect(result.errors?.[0]?.extensions).toEqual({
			code: 'UNAUTHENTICATED',
			subgraph: 'users',
		});
	});

	test('a mutation that fails is null with its error, and the next one still runs', async () => {
		await using at = routerWith({
			subgraphs: { users: { url: await closedUrl() } },
		});
		const result = await at.router.execute({
			document:
				'mutation { rename(id: "u1", name: "Z") { id } setPrice(id: "p1", price: 1) { price } }',
		});
		expect(result.data).toEqual({ rename: null, setPrice: { price: 1 } });
		expect(result.errors?.[0]?.extensions?.['code']).toBe(
			'SUBGRAPH_UNAVAILABLE',
		);
		expect(result.errors?.[0]?.path).toEqual(['rename']);
		expect(fx.log).toEqual(['setPrice']);
	});
});
