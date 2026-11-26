import { describe, expect, test } from 'bun:test';
import { GraxiaConfigError } from '@softistx/graxia';
import { SubgraphError } from '../errors';
import { resolveSubgraphs } from '../resolve';
import { callSubgraph, type SubgraphTarget } from './call';
import { readResult } from './response';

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
