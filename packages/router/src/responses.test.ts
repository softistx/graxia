import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from 'bun:test';
import { SubgraphError } from './errors';
import { errorHarness } from './errors.test-util';
import { readResult } from './executor/response';
import { type Fixture, startFixture } from './fixtures.test-util';

let fx: Fixture;
const { routerWith, brokenUsers, stop } = errorHarness(() => fx);

beforeAll(async () => {
	fx = await startFixture();
});
beforeEach(() => fx.reset());
afterAll(async () => {
	await stop();
	await fx.stop();
});

const ME = '{ me { name } }';
const json = (body: unknown, status = 200) => Response.json(body, { status });

describe('a body that is not a GraphQL response', () => {
	test.each([
		['a page that is not JSON', () => new Response('<html>hello</html>'), 200],
		['JSON that is not a GraphQL response', () => json({ ok: true }), 200],
		[
			'a 500 without a GraphQL body',
			() => new Response('boom', { status: 500 }),
			500,
		],
		['a 404 from the wrong path', () => json({ error: 'not found' }, 404), 404],
		['data that is not an object', () => json({ data: 5 }), 200],
		['data that is a list', () => json({ data: [] }), 200],
		['no data and no error', () => json({ errors: [] }), 200],
		['an error that is null', () => json({ errors: [null] }), 200],
		['an error that is a string', () => json({ errors: ['x'] }), 200],
		[
			'an error without a message',
			() => json({ data: null, errors: [{}] }),
			200,
		],
		['errors that are not a list', () => json({ data: {}, errors: 'x' }), 200],
		['a body that is null', () => json(null), 200],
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

	test('a redirect is not followed: SUBGRAPH_BAD_RESPONSE with its status', async () => {
		let followed = 0;
		const elsewhere = brokenUsers(() => {
			followed += 1;
			return json({ data: { me: { name: 'Mallory' } } });
		});
		const target = elsewhere.subgraphs?.['users']?.url ?? '';
		await using at = routerWith(
			brokenUsers(
				() =>
					new Response(null, { status: 307, headers: { location: target } }),
			),
		);
		const result = await at.router.execute({ document: ME });
		expect(result.data).toEqual({ me: null });
		expect(result.errors?.[0]?.message).toBe(
			'The users subgraph answered 307, a redirect, which the router does not follow.',
		);
		expect(result.errors?.[0]?.extensions).toMatchObject({
			code: 'SUBGRAPH_BAD_RESPONSE',
			subgraph: 'users',
			status: 307,
		});
		expect(followed).toBe(0);
	});

	test('the body of a redirect is cancelled, not left unread', async () => {
		let cancelled = false;
		const body = new ReadableStream<Uint8Array>({
			cancel() {
				cancelled = true;
			},
		});
		const read = readResult(new Response(body, { status: 302 }), 'users');
		await expect(read).rejects.toBeInstanceOf(SubgraphError);
		expect(cancelled).toBe(true);
	});
});

describe('the status of a subgraph answer', () => {
	test.each([502, 503, 504])(
		'SUBGRAPH_UNAVAILABLE when a proxy answers %d',
		async (status) => {
			await using at = routerWith(
				brokenUsers(() => new Response('upstream down', { status })),
			);
			const result = await at.router.execute({ document: ME });
			expect(result.data).toEqual({ me: null });
			expect(result.errors?.[0]?.message).toBe(
				`The users subgraph is unavailable: its endpoint answered ${status}.`,
			);
			expect(result.errors?.[0]?.extensions).toMatchObject({
				code: 'SUBGRAPH_UNAVAILABLE',
				subgraph: 'users',
				status,
			});
		},
	);

	test.each([401, 502, 503, 504])(
		'a GraphQL body is read on a %d',
		async (status) => {
			const refusal = {
				errors: [
					{ message: 'Sign in.', extensions: { code: 'UNAUTHENTICATED' } },
				],
			};
			await using at = routerWith(brokenUsers(() => json(refusal, status)));
			const result = await at.router.execute({ document: ME });
			expect(result.errors?.[0]?.message).toBe('Sign in.');
			expect(result.errors?.[0]?.extensions).toEqual({
				code: 'UNAUTHENTICATED',
				subgraph: 'users',
			});
		},
	);

	test('data is read on a status that is not 2xx, with its errors', async () => {
		const partial = {
			data: { me: { name: null } },
			errors: [
				{
					message: 'No name.',
					path: ['me', 'name'],
					extensions: { code: 'NOT_FOUND' },
				},
			],
		};
		await using at = routerWith(brokenUsers(() => json(partial, 500)));
		const result = await at.router.execute({ document: ME });
		expect(result.data).toEqual({ me: { name: null } });
		expect(result.errors).toHaveLength(1);
		expect(result.errors?.[0]?.path).toEqual(['me', 'name']);
		expect(result.errors?.[0]?.extensions?.['code']).toBe('NOT_FOUND');
	});

	test('SUBGRAPH_TIMEOUT when the body stops before its end', async () => {
		const stalled = () =>
			new Response(
				new ReadableStream({
					start(controller) {
						controller.enqueue(new TextEncoder().encode('{"data":'));
					},
				}),
				{ headers: { 'content-type': 'application/json' } },
			);
		await using at = routerWith({
			...brokenUsers(stalled),
			subgraphTimeoutMs: 60,
		});
		const started = performance.now();
		const result = await at.router.execute({ document: ME });
		expect(performance.now() - started).toBeLessThan(1_000);
		expect(result.data).toEqual({ me: null });
		expect(result.errors?.[0]?.message).toBe(
			'The users subgraph did not answer within 60 ms.',
		);
		expect(result.errors?.[0]?.extensions?.['code']).toBe('SUBGRAPH_TIMEOUT');
	});
});
