import { describe, expect, test } from 'bun:test';
import { GraxiaConfigError } from '@softistx/graxia';
import { SubgraphError, toThrown } from '../errors';
import { resolveSubgraphs } from '../resolve';
import { callSubgraph, type SubgraphTarget } from './call';
import { inProcessTransport } from './in-process';
import { readResult } from './response';
import { openSse } from './sse-client';

const OK = JSON.stringify({ data: { hi: 'there' } });

/** A body streamed in `chunks`, with no Content-Length. */
function streamed(chunks: string[], init: ResponseInit = {}): Response {
	const encoder = new TextEncoder();
	return new Response(
		new ReadableStream({
			pull(controller) {
				const next = chunks.shift();
				if (next === undefined) controller.close();
				else controller.enqueue(encoder.encode(next));
			},
		}),
		init,
	);
}

const caught = async (promise: Promise<unknown>): Promise<SubgraphError> => {
	const error = await promise.then(
		() => undefined,
		(e: unknown) => e,
	);
	expect(error).toBeInstanceOf(SubgraphError);
	return error as SubgraphError;
};

describe('the size cap of a subgraph response', () => {
	test('a body under the cap is read', async () => {
		const result = await readResult(new Response(OK), 'users', OK.length);
		expect(result).toEqual({ data: { hi: 'there' } });
	});

	test('a body is read under the default cap when none is given', async () => {
		expect(await readResult(new Response(OK), 'users')).toEqual({
			data: { hi: 'there' },
		});
	});

	test('a Content-Length over the cap refuses at once and cancels the body', async () => {
		let cancelled = false;
		const response = new Response(
			new ReadableStream({
				pull() {
					throw new Error('the body must not be read');
				},
				cancel() {
					cancelled = true;
				},
			}),
			{ headers: { 'content-length': '5000' } },
		);
		const error = await caught(readResult(response, 'users', 100));
		expect(error.code).toBe('SUBGRAPH_BAD_RESPONSE');
		expect(error.message).toContain('maxResponseBytes (100 bytes)');
		expect(cancelled).toBe(true);
	});

	test('a streamed body with no Content-Length is cut once over the cap', async () => {
		let pulls = 0;
		let cancelled = false;
		const response = new Response(
			new ReadableStream({
				pull(controller) {
					pulls++;
					controller.enqueue(new TextEncoder().encode('SECRET'.repeat(10)));
				},
				cancel() {
					cancelled = true;
				},
			}),
		);
		expect(response.headers.has('content-length')).toBe(false);
		const error = await caught(readResult(response, 'users', 100));
		expect(error.code).toBe('SUBGRAPH_BAD_RESPONSE');
		expect(error.message).not.toContain('SECRET');
		expect(cancelled).toBe(true);
		expect(pulls).toBeLessThan(10);
	});

	test('a body of exactly the cap is read', async () => {
		const result = await readResult(
			streamed([OK.slice(0, 5), OK.slice(5)]),
			'users',
			OK.length,
		);
		expect(result.data).toEqual({ hi: 'there' });
	});

	test('callSubgraph applies the target cap', async () => {
		const target: SubgraphTarget = {
			subgraph: 'users',
			url: 'http://users.test/graphql',
			where: 'at http://users.test/graphql',
			timeoutMs: 5_000,
			maxResponseBytes: 10,
			transport: async () => streamed([OK]),
		};
		const error = await caught(callSubgraph(target, '{}'));
		expect(error.code).toBe('SUBGRAPH_BAD_RESPONSE');
	});
});

describe('the size cap, edge cases', () => {
	test('a body of cap + 1 bytes is refused, the cap itself is not', async () => {
		const exact = `{"data":{"a":"${'x'.repeat(10)}"}}`;
		const max = new TextEncoder().encode(exact).byteLength;
		expect((await readResult(streamed([exact]), 'u', max)).data).toBeDefined();
		const error = await caught(readResult(streamed([`${exact} `]), 'u', max));
		expect(error.code).toBe('SUBGRAPH_BAD_RESPONSE');
	});

	test('a multi-byte character split across chunks is decoded whole', async () => {
		const bytes = new TextEncoder().encode('{"data":{"a":"é€"}}');
		const cut = bytes.indexOf(0xc3) + 1; // between the two bytes of "é"
		const response = new Response(
			new ReadableStream({
				start(controller) {
					controller.enqueue(bytes.slice(0, cut));
					controller.enqueue(bytes.slice(cut));
					controller.close();
				},
			}),
		);
		const result = await readResult(response, 'u', bytes.byteLength);
		expect(result.data).toEqual({ a: 'é€' });
	});

	test.each(['abc', '12abc', '-5', '1e3', ''])(
		'a Content-Length of %p falls back to counting',
		async (length) => {
			const big = streamed([OK.repeat(10)], {
				headers: { 'content-length': length },
			});
			const error = await caught(readResult(big, 'u', OK.length));
			expect(error.message).toContain('maxResponseBytes');
			const small = streamed([OK], { headers: { 'content-length': length } });
			expect((await readResult(small, 'u', OK.length)).data).toBeDefined();
		},
	);

	test('the error carries its own fix on an unmasked router', async () => {
		const error = await caught(readResult(streamed([OK]), 'users', 3));
		const thrown = toThrown(error, true) as Error & {
			extensions?: Record<string, unknown>;
		};
		expect(thrown.extensions?.['fix']).toBe(
			'Raise maxResponseBytes on subgraphs.users in createRouter (or subgraphMaxResponseBytes), or bound what the subgraph returns.',
		);
		expect(thrown.extensions?.['code']).toBe('SUBGRAPH_BAD_RESPONSE');
	});

	test('an in-process app that streams past the cap is cut', async () => {
		let cancelled = false;
		const app = {
			path: '/graphql',
			serverContext: undefined,
			fetch: async () =>
				new Response(
					new ReadableStream({
						pull(controller) {
							controller.enqueue(new TextEncoder().encode('x'.repeat(50)));
						},
						cancel() {
							cancelled = true;
						},
					}),
				),
		};
		const transport = inProcessTransport(app, {
			subgraph: 'users',
			maxBytes: 100,
		});
		const error = await caught(
			transport('http://graxia.local/graphql', {
				method: 'POST',
				headers: {},
				body: '{}',
				signal: new AbortController().signal,
			}),
		);
		expect(error.code).toBe('SUBGRAPH_BAD_RESPONSE');
		expect(cancelled).toBe(true);
	});

	test('a refused subscription over the cap is cut', async () => {
		const transport = (async () =>
			streamed([OK.repeat(10)], {
				headers: { 'content-type': 'application/json' },
			})) as never;
		const target: SubgraphTarget = {
			subgraph: 'feed',
			url: 'http://feed.test/graphql',
			where: 'at http://feed.test/graphql',
			timeoutMs: 5_000,
			maxResponseBytes: OK.length,
			transport,
		};
		const error = await caught(
			openSse(target, {
				body: '{}',
				headers: new Headers(),
				transport,
				client: undefined,
			}),
		);
		expect(error.code).toBe('SUBGRAPH_BAD_RESPONSE');
		expect(error.message).toContain('maxResponseBytes');
	});
});

describe('the maxResponseBytes option', () => {
	const composed = [{ name: 'users', url: 'http://users.test/graphql' }];
	const resolve = (entry: Record<string, unknown>) =>
		resolveSubgraphs(composed, {
			subgraphs: { users: entry as never },
		}).get('users');

	test('defaults to 10 MiB', () => {
		expect(
			resolve({ url: 'http://users.test/graphql' })?.maxResponseBytes,
		).toBe(10 * 1024 * 1024);
	});

	test('takes a whole number of bytes', () => {
		expect(
			resolve({ url: 'http://users.test/graphql', maxResponseBytes: 2048 })
				?.maxResponseBytes,
		).toBe(2048);
	});

	test('subgraphMaxResponseBytes is the fallback, a subgraph value wins', () => {
		const resolved = resolveSubgraphs(
			[...composed, { name: 'b', url: 'http://b.test/graphql' }],
			{
				subgraphMaxResponseBytes: 500,
				subgraphs: {
					users: { url: 'http://users.test/graphql', maxResponseBytes: 7 },
				},
			},
		);
		expect(resolved.get('users')?.maxResponseBytes).toBe(7);
		expect(resolved.get('b')?.maxResponseBytes).toBe(500);
		expect(() =>
			resolveSubgraphs(composed, { subgraphMaxResponseBytes: 0 }),
		).toThrow('subgraphMaxResponseBytes must be a whole number');
	});

	test.each([0, -1, 1.5, Number.NaN, '100', Number.POSITIVE_INFINITY])(
		'refuses %p',
		(value) => {
			expect(() =>
				resolve({ url: 'http://users.test/graphql', maxResponseBytes: value }),
			).toThrow(GraxiaConfigError);
			expect(() =>
				resolve({ url: 'http://users.test/graphql', maxResponseBytes: value }),
			).toThrow('subgraphs.users.maxResponseBytes must be a whole number');
		},
	);
});
