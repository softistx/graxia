import { afterEach, describe, expect, test } from 'bun:test';
import { createGraxia } from '@softistx/graxia';
import { createSubgraphSchema } from '../create-subgraph-schema';
import { type SubgraphKey, signSubgraphToken } from '../token';
import type { SubgraphAuthOptions } from './options';
import { boundStream } from './sse-age';
import { subgraphAuth } from './subgraph-auth';

const key: SubgraphKey = {
	kid: '2026-11',
	secret: 'graxia-test-secret-0123456789abcdef',
};
const NAME = 'products';

const schema = createSubgraphSchema()({
	typeDefs: `
		extend schema @link(url: "https://specs.apollo.dev/federation/v2.9", import: ["@key"])
		type Query { hello: String }
		type Subscription { tick: Int }
	`,
	resolvers: {
		Query: { hello: () => 'world' },
		Subscription: {
			tick: {
				async *subscribe() {
					for (let i = 0; ; i++) {
						yield { tick: i };
						await new Promise((resolve) => setTimeout(resolve, 100));
					}
				},
			},
		},
	},
});

const servers: { stop(force?: boolean): unknown }[] = [];
afterEach(() => {
	for (const server of servers.splice(0)) server.stop(true);
});

async function stream(options: Partial<SubgraphAuthOptions>, signed = true) {
	const graxia = createGraxia({
		schema,
		onUnexpected: false,
		plugins: [subgraphAuth({ name: NAME, keys: [key], ...options })],
	});
	const server = graxia.serve({ port: 0 });
	servers.push(server);
	const body = JSON.stringify({ query: 'subscription { tick }' });
	const headers: Record<string, string> = {
		'content-type': 'application/json',
		accept: 'text/event-stream',
	};
	if (signed)
		headers['x-graxia-subgraph-token'] = await signSubgraphToken({
			name: NAME,
			key,
			body,
		});
	const started = performance.now();
	const response = await fetch(`http://localhost:${server.port}/graphql`, {
		method: 'POST',
		headers,
		body,
	});
	return { response, started };
}

describe('subgraphAuth: the age of an event stream', () => {
	test('a signed stream ends with a complete event at maxConnectionAgeSeconds', async () => {
		const { response, started } = await stream({ maxConnectionAgeSeconds: 1 });
		expect(response.headers.get('content-type')).toContain('text/event-stream');
		const text = await response.text();
		const elapsed = performance.now() - started;
		expect(text).toContain('event: next');
		expect(text.trimEnd().endsWith('event: complete\ndata:')).toBe(true);
		expect(elapsed).toBeGreaterThan(900);
		expect(elapsed).toBeLessThan(3_000);
	});
});

describe('boundStream', () => {
	test('a single result is returned as it is', () => {
		const result = { data: { hello: 'world' } };
		expect(boundStream(result, 1)).toBe(result);
	});

	test('ends an idle source at the deadline and releases it', async () => {
		let released = false;
		const source: AsyncIterableIterator<unknown> = {
			[Symbol.asyncIterator]: () => source,
			next: () => new Promise(() => {}),
			return: async () => {
				released = true;
				return { done: true, value: undefined };
			},
		};
		const bounded = boundStream(
			source as never,
			0.05,
		) as AsyncIterator<unknown>;
		expect(await bounded.next()).toEqual({ done: true, value: undefined });
		expect(released).toBe(true);
	});

	test('passes results through and clears the timer when the client leaves', async () => {
		const source = (async function* () {
			yield 1;
			yield 2;
		})();
		const bounded = boundStream(
			source as never,
			3_600,
		) as AsyncIterator<number>;
		expect(await bounded.next()).toEqual({ done: false, value: 1 });
		expect(await bounded.return?.()).toEqual({ done: true, value: undefined });
	});
});
