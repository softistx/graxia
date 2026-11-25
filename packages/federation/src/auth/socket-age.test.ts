import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { createGraxia } from '@softistx/graxia';
import { createSubgraphSchema } from '../create-subgraph-schema';
import { type SubgraphKey, signSubgraphToken } from '../token';
import type { SubgraphAuthOptions } from './options';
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
	`,
	resolvers: { Query: { hello: () => 'world' } },
});

const servers: { stop(force?: boolean): unknown }[] = [];
afterEach(() => {
	for (const server of servers.splice(0)) server.stop(true);
});

/** A socket opened with a router token; `send` subscribes, `closed` resolves with the close. */
function open(
	options: Partial<SubgraphAuthOptions>,
	sign: Partial<Parameters<typeof signSubgraphToken>[0]> = {},
) {
	const graxia = createGraxia({
		schema,
		onUnexpected: false,
		plugins: [subgraphAuth({ name: NAME, keys: [key], ...options })],
	});
	const server = graxia.serve({ port: 0 });
	servers.push(server);
	const socket = new WebSocket(
		`ws://localhost:${server.port}/graphql`,
		'graphql-transport-ws',
	);
	const messages: Record<string, unknown>[] = [];
	const waiting: (() => void)[] = [];
	const closed = new Promise<{ code: number; reason: string }>((resolve) => {
		socket.onclose = (event) =>
			resolve({ code: event.code, reason: event.reason });
	});
	socket.onopen = async () => {
		const token = await signSubgraphToken({
			name: NAME,
			key,
			ws: true,
			...sign,
		} as Parameters<typeof signSubgraphToken>[0]);
		socket.send(
			JSON.stringify({
				type: 'connection_init',
				payload: { graxiaSubgraphToken: token },
			}),
		);
	};
	socket.onmessage = (event) => {
		messages.push(JSON.parse(String(event.data)));
		for (const wake of waiting.splice(0)) wake();
	};
	const message = async (id: string, type: string) => {
		while (true) {
			const found = messages.find((m) => m['id'] === id && m['type'] === type);
			if (found) return found;
			await new Promise<void>((resolve) => waiting.push(resolve));
		}
	};
	const acked = async () => {
		while (!messages.some((m) => m['type'] === 'connection_ack'))
			await new Promise<void>((resolve) => waiting.push(resolve));
	};
	const subscribe = async (id: string) => {
		await acked();
		socket.send(
			JSON.stringify({
				id,
				type: 'subscribe',
				payload: { query: '{ hello }' },
			}),
		);
	};
	return { socket, closed, message, subscribe, acked };
}

const within = <T>(promise: Promise<T>, ms: number) =>
	Promise.race([
		promise,
		new Promise<'open'>((resolve) => setTimeout(() => resolve('open'), ms)),
	]);

describe('subgraphAuth: the age of a socket', () => {
	test('a socket closes with 4403 once it outlives maxConnectionAgeSeconds', async () => {
		const run = open({ maxConnectionAgeSeconds: 1 });
		await run.subscribe('0');
		expect((await run.message('0', 'next'))['payload']).toEqual({
			data: { hello: 'world' },
		});
		const closed = await within(run.closed, 3_000);
		expect(closed).toEqual({
			code: 4403,
			reason: expect.stringContaining('outlived its subgraph token'),
		});
	});

	test('the deadline ignores the token expiry: a short token does not shorten the socket', async () => {
		const run = open(
			{ skewSeconds: 0, maxConnectionAgeSeconds: 3_600 },
			{ ttlSeconds: 1 },
		);
		await run.subscribe('0');
		await run.message('0', 'next');
		expect(await within(run.closed, 2_200)).toBe('open');
		await run.subscribe('1');
		expect((await run.message('1', 'next'))['payload']).toEqual({
			data: { hello: 'world' },
		});
		run.socket.close();
	});

	test('a socket under its limits stays open', async () => {
		const run = open({});
		await run.subscribe('0');
		await run.message('0', 'next');
		expect(await within(run.closed, 1_200)).toBe('open');
		run.socket.close();
	});

	test('an idle socket outlives neither maxConnectionAgeSeconds nor its token', async () => {
		let at = Date.now();
		const run = open(
			{ now: () => at, maxConnectionAgeSeconds: 60 },
			{ now: () => at },
		);
		await run.acked();
		// No operation yet: the clock started at connection_init.
		at += 3_600_000;
		await run.subscribe('0');
		const outcome = await Promise.race([
			run
				.message('0', 'error')
				.then(
					(m) =>
						(m['payload'] as { extensions?: { code?: string } }[])[0]
							?.extensions?.code,
				),
			run.closed.then((c) => c.code),
		]);
		expect([4403, 'SUBGRAPH_TOKEN_EXPIRED']).toContain(outcome ?? '');
		run.socket.close();
	});

	test('a subscribe past the deadline is refused as expired', async () => {
		let at = Date.now();
		const run = open(
			{ now: () => at, maxConnectionAgeSeconds: 60 },
			{
				now: () => at,
			},
		);
		await run.subscribe('0');
		await run.message('0', 'next');
		at += 120_000;
		await run.subscribe('1');
		const refused = await run.message('1', 'error');
		expect(
			(refused['payload'] as { extensions?: { code?: string } }[])[0]
				?.extensions?.code,
		).toBe('SUBGRAPH_TOKEN_EXPIRED');
		run.socket.close();
	});

	test('the timer is cleared when the socket closes first', async () => {
		const set = spyOn(globalThis, 'setTimeout');
		const cleared = spyOn(globalThis, 'clearTimeout');
		try {
			const run = open({ maxConnectionAgeSeconds: 3_600 });
			await run.subscribe('0');
			await run.message('0', 'next');
			const age = set.mock.results.find(
				(_, index) => Number(set.mock.calls[index]?.[1]) > 10_000,
			);
			expect(age).toBeDefined();
			run.socket.close();
			await run.closed;
			await Bun.sleep(20);
			expect(cleared.mock.calls.map((call) => call[0])).toContain(
				age?.value as ReturnType<typeof setTimeout>,
			);
		} finally {
			set.mockRestore();
			cleared.mockRestore();
		}
	});
});

describe('subgraphAuth: maxConnectionAgeSeconds', () => {
	const bad = (value: unknown) => () =>
		subgraphAuth({
			name: NAME,
			keys: [key],
			maxConnectionAgeSeconds: value as number,
		});

	test.each([
		['zero', 0],
		['negative', -5],
		['fractional', 1.5],
		['NaN', Number.NaN],
		['infinite', Infinity],
		['over the timer limit', 2_147_484],
		['a string', '300'],
	])('%s is refused naming the option', (_label, value) => {
		expect(bad(value)).toThrow(
			'subgraphAuth: "maxConnectionAgeSeconds" must be a whole number of seconds from 1 to 2147483, such as 300.',
		);
	});

	test('the default follows maxTtlSeconds, whatever its size', () => {
		for (const maxTtlSeconds of [0.4, 300, 1e12]) {
			expect(() =>
				subgraphAuth({ name: NAME, keys: [key], maxTtlSeconds }),
			).not.toThrow();
		}
	});
});
