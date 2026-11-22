import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createRouter } from '../create-router';
import { startStack } from '../subscriptions.test-util';
import { subscribeWs } from '../subscriptions-client.test-util';
import {
	ME,
	startVersion,
	supergraphFile,
	until,
	type Version,
} from './versions.test-util';

let v1: Version;
let v2: Version;
beforeAll(async () => {
	[v1, v2] = await Promise.all([startVersion('v1'), startVersion('v2')]);
});
afterAll(() => Promise.all([v1.stop(), v2.stop()]));

/** A graphql-transport-ws client that runs one query and keeps the socket open. */
async function connect(url: string) {
	const socket = new WebSocket(url, 'graphql-transport-ws');
	const inbox: { type: string; payload?: unknown }[] = [];
	const closed = Promise.withResolvers<number>();
	socket.onmessage = (event) => inbox.push(JSON.parse(String(event.data)));
	socket.onclose = (event) => closed.resolve(event.code);
	await new Promise<void>((resolve) => {
		socket.onopen = () => resolve();
	});
	socket.send(JSON.stringify({ type: 'connection_init' }));
	await until(() => inbox.some((message) => message.type === 'connection_ack'));
	let id = 0;
	return {
		closed: closed.promise,
		async name(): Promise<string> {
			const mine = String(++id);
			socket.send(
				JSON.stringify({ id: mine, type: 'subscribe', payload: { query: ME } }),
			);
			await until(() =>
				inbox.some(
					(m) => m.type === 'next' && (m as { id?: string }).id === mine,
				),
			);
			const next = inbox.find(
				(m) => m.type === 'next' && (m as { id?: string }).id === mine,
			);
			const payload = next?.payload as
				| { data: { me: { name: string } } }
				| undefined;
			return payload?.data.me.name ?? 'no answer';
		},
		close: () => socket.close(),
	};
}

describe('sockets across a swap', () => {
	test('a socket stays on the supergraph that upgraded it and is closed with 1001 at drainMs', async () => {
		const dir = await supergraphFile(v1.sdl);
		await using router = createRouter({
			supergraph: { file: dir.file, watch: false },
			reload: { drainMs: 400 },
		});
		await router.ready;
		const server = router.serve({ hostname: '127.0.0.1', port: 0 });
		const url = `ws://127.0.0.1:${server.port}/graphql`;
		const old = await connect(url);
		expect(await old.name()).toBe('v1');
		await dir.replace(v2.sdl);
		await router.reload();
		// The old socket still answers on its schema, a new one on the new schema.
		expect(await old.name()).toBe('v1');
		const fresh = await connect(url);
		expect(await fresh.name()).toBe('v2');
		const swappedAt = performance.now();
		expect(await old.closed).toBe(1001);
		expect(performance.now() - swappedAt).toBeLessThan(2_000);
		// The new socket is untouched by the old generation's disposal.
		expect(await fresh.name()).toBe('v2');
		fresh.close();
		await dir.remove();
	});

	test('a swap with no socket and nothing in flight retires the old generation at once', async () => {
		const dir = await supergraphFile(v1.sdl);
		const router = createRouter({
			supergraph: { file: dir.file, watch: false },
			reload: { drainMs: 60_000 },
		});
		await router.ready;
		await dir.replace(v2.sdl);
		await router.reload();
		const started = performance.now();
		await router.dispose();
		expect(performance.now() - started).toBeLessThan(1_000);
		await dir.remove();
	});

	test('dispose closes the sockets of every generation without waiting for the drain', async () => {
		const dir = await supergraphFile(v1.sdl);
		const router = createRouter({
			supergraph: { file: dir.file, watch: false },
			reload: { drainMs: 60_000 },
		});
		await router.ready;
		const server = router.serve({ hostname: '127.0.0.1', port: 0 });
		const old = await connect(`ws://127.0.0.1:${server.port}/graphql`);
		await dir.replace(v2.sdl);
		await router.reload();
		const started = performance.now();
		await router.dispose({ timeout: 200 });
		expect(await old.closed).toBe(1001);
		expect(performance.now() - started).toBeLessThan(2_000);
		await dir.remove();
	});

	test('dispose settles while a socket is open on the generation that serves, and closes it with 1001', async () => {
		const router = createRouter({ supergraph: v1.sdl });
		await router.ready;
		const server = router.serve({ hostname: '127.0.0.1', port: 0 });
		const socket = await connect(`ws://127.0.0.1:${server.port}/graphql`);
		expect(await socket.name()).toBe('v1');
		await router.dispose({ timeout: 200 });
		expect(await socket.closed).toBe(1001);
	});

	test('a refused upgrade does not hold the drain of its generation', async () => {
		const dir = await supergraphFile(v1.sdl);
		const router = createRouter({
			supergraph: { file: dir.file, watch: false },
			reload: { drainMs: 60_000 },
		});
		await router.ready;
		const server = router.serve({ hostname: '127.0.0.1', port: 0 });
		// No `graphql-transport-ws` protocol: the upgrade is refused.
		const refused = new WebSocket(`ws://127.0.0.1:${server.port}/graphql`);
		await new Promise((resolve) => {
			refused.onerror = resolve;
			refused.onclose = resolve;
		});
		await dir.replace(v2.sdl);
		await router.reload();
		const started = performance.now();
		await router.dispose();
		expect(performance.now() - started).toBeLessThan(2_000);
		await dir.remove();
	});
});

describe('subscriptions across a swap', () => {
	test('an open federated subscription on the old generation is closed at drainMs, upstream too', async () => {
		const stack = await startStack();
		const dir = await supergraphFile(stack.sdl);
		await using router = createRouter({
			supergraph: { file: dir.file, watch: false },
			reload: { drainMs: 300 },
			onUnexpected: false,
		});
		await router.ready;
		const server = router.serve({ hostname: '127.0.0.1', port: 0 });
		const seen = await subscribeWs(
			`ws://127.0.0.1:${server.port}/graphql`,
			'subscription { userJoined { id name } }',
		);
		await until(() => stack.feed.open() === 1);
		await dir.replace(`${stack.sdl}\n# reloaded\n`);
		await router.reload();
		stack.feed.push('u1');
		await seen.events(1);
		await until(() => stack.feed.open() === 0, 3_000);
		expect(stack.feed.log).toContain('closed');
		await dir.remove();
		await stack.stop();
	});
});
