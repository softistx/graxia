import { afterEach, describe, expect, spyOn, test } from 'bun:test';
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
	test('a signed stream ends with the expiry error and a complete at maxConnectionAgeSeconds', async () => {
		const { response, started } = await stream({ maxConnectionAgeSeconds: 1 });
		expect(response.headers.get('content-type')).toContain('text/event-stream');
		const text = await response.text();
		const elapsed = performance.now() - started;
		const events = text
			.split('\n\n')
			.filter((block) => block.includes('event:'));
		const last = events.at(-1) ?? '';
		const expiry = events.at(-2) ?? '';
		expect(last).toContain('event: complete');
		expect(expiry).toContain('event: next');
		const payload = JSON.parse(expiry.split('data: ')[1] ?? '{}');
		expect(payload.errors[0].extensions.code).toBe('SUBGRAPH_TOKEN_EXPIRED');
		expect(payload.errors[0].extensions.http).toBeUndefined();
		expect(text).toContain('"tick":0');
		expect(elapsed).toBeGreaterThan(900);
		expect(elapsed).toBeLessThan(3_000);
	});

	test('an unsigned stream under protect "federation" is not bounded', async () => {
		const { response } = await stream(
			{ maxConnectionAgeSeconds: 1, protect: 'federation' },
			false,
		);
		const reader = (response.body as ReadableStream<Uint8Array>).getReader();
		let text = '';
		const decoder = new TextDecoder();
		const deadline = Date.now() + 1_600;
		while (Date.now() < deadline) {
			const read = await Promise.race([
				reader.read(),
				new Promise<'wait'>((resolve) =>
					setTimeout(() => resolve('wait'), 200),
				),
			]);
			if (read !== 'wait') {
				if (read.done) break;
				text += decoder.decode(read.value);
			}
		}
		await reader.cancel();
		expect(text).toContain('"tick":');
		expect(text).not.toContain('SUBGRAPH_TOKEN_EXPIRED');
		expect(text).not.toContain('event: complete');
	});

	test('a socket is not wrapped: it closes with 4403 and no complete', async () => {
		const graxia = createGraxia({
			schema,
			onUnexpected: false,
			plugins: [
				subgraphAuth({ name: NAME, keys: [key], maxConnectionAgeSeconds: 1 }),
			],
		});
		const server = graxia.serve({ port: 0 });
		servers.push(server);
		const socket = new WebSocket(
			`ws://localhost:${server.port}/graphql`,
			'graphql-transport-ws',
		);
		const types: string[] = [];
		const closed = new Promise<number>((resolve) => {
			socket.onclose = (event) => resolve(event.code);
		});
		socket.onopen = async () => {
			const token = await signSubgraphToken({ name: NAME, key, ws: true });
			socket.send(
				JSON.stringify({
					type: 'connection_init',
					payload: { graxiaSubgraphToken: token },
				}),
			);
		};
		socket.onmessage = (event) => {
			const message = JSON.parse(String(event.data));
			types.push(message.type);
			if (message.type === 'connection_ack')
				socket.send(
					JSON.stringify({
						id: '0',
						type: 'subscribe',
						payload: { query: 'subscription { tick }' },
					}),
				);
		};
		expect(await closed).toBe(4403);
		expect(types).toContain('next');
		expect(types).not.toContain('complete');
	});
});

const stream$ = (
	next: () => Promise<IteratorResult<unknown>>,
	onReturn: () => void,
) => {
	const source: AsyncIterableIterator<unknown> = {
		[Symbol.asyncIterator]: () => source,
		next,
		return: async () => {
			onReturn();
			return { done: true, value: undefined };
		},
	};
	return boundStream(source as never, 0.05) as AsyncIterableIterator<unknown>;
};

describe('boundStream', () => {
	test('a single result is returned as it is', () => {
		const result = { data: { hello: 'world' } };
		expect(boundStream(result, 1)).toBe(result);
	});

	test('fails an idle source at the deadline with the expiry code and releases it once', async () => {
		let released = 0;
		const bounded = stream$(
			() => new Promise(() => {}),
			() => released++,
		);
		const failure = await bounded.next().catch((error) => error);
		expect(failure.extensions.code).toBe('SUBGRAPH_TOKEN_EXPIRED');
		expect(await bounded.next()).toEqual({ done: true, value: undefined });
		await bounded.return?.();
		expect(released).toBe(1);
	});

	test('clears the timer and releases the source when the client leaves', async () => {
		const clear = spyOn(globalThis, 'clearTimeout');
		let released = 0;
		const bounded = stream$(
			async () => ({ done: false, value: 1 }),
			() => released++,
		);
		expect(await bounded.next()).toEqual({ done: false, value: 1 });
		const before = clear.mock.calls.length;
		await bounded.return?.();
		expect(released).toBe(1);
		expect(clear.mock.calls.length).toBeGreaterThan(before);
		clear.mockRestore();
	});

	test('clears the timer when the source fails', async () => {
		const clear = spyOn(globalThis, 'clearTimeout');
		const bounded = stream$(
			async () => {
				throw new Error('boom');
			},
			() => {},
		);
		const before = clear.mock.calls.length;
		await expect(bounded.next()).rejects.toThrow('boom');
		expect(clear.mock.calls.length).toBeGreaterThan(before);
		expect(await bounded.next()).toEqual({ done: true, value: undefined });
		clear.mockRestore();
	});

	test('does not pull the source again once the age is reached', async () => {
		let pulls = 0;
		const bounded = stream$(
			async () => {
				pulls++;
				return { done: false, value: pulls };
			},
			() => {},
		);
		expect(await bounded.next()).toEqual({ done: false, value: 1 });
		await new Promise((resolve) => setTimeout(resolve, 120));
		const failure = await bounded.next().catch((error) => error);
		expect(failure.extensions.code).toBe('SUBGRAPH_TOKEN_EXPIRED');
		expect(pulls).toBe(1);
	});
});
