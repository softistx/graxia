import { describe, expect, test } from 'bun:test';
import { GraxiaConfigError } from '@softistx/graxia';
import { createRouter } from './create-router';
import { serveRaw } from './fixtures.test-util';
import { probeAnswer, resolveHealth } from './health';
import { USERS } from './subgraphs.test-util';

const url = (server: { url: string | URL }, path: string) =>
	new URL(path, server.url);

describe('resolveHealth', () => {
	test('is off unless asked for, and has default paths', () => {
		expect(resolveHealth(undefined)).toBeUndefined();
		expect(resolveHealth(false)).toBeUndefined();
		expect(resolveHealth(true)).toMatchObject({
			livePath: '/healthz',
			readyPath: '/readyz',
			drainDelayMs: 1000,
		});
	});

	test('refuses a drainDelayMs that is not a whole number of milliseconds from 0 to 60000', () => {
		for (const drainDelayMs of [-1, 1.5, 60_001])
			expect(() => resolveHealth({ drainDelayMs })).toThrow(
				/health\.drainDelayMs must be a whole number/,
			);
		expect(resolveHealth({ drainDelayMs: 0 })?.drainDelayMs).toBe(0);
	});

	test('refuses a path that is not absolute, and two equal paths', () => {
		expect(() => resolveHealth({ livePath: 'live' })).toThrow(
			GraxiaConfigError,
		);
		expect(() =>
			resolveHealth({ livePath: '/probe', readyPath: '/probe' }),
		).toThrow(GraxiaConfigError);
	});
});

describe('probeAnswer', () => {
	const health = resolveHealth(true);
	const ask = (path: string, method = 'GET') =>
		new Request(`http://x${path}`, { method });

	test('/readyz is 503 while disposing, even with a generation loaded', async () => {
		const answer = probeAnswer(
			health,
			{ active: {} as never, closed: true },
			ask('/readyz'),
		);
		expect(answer?.status).toBe(503);
		expect(await answer?.json()).toEqual({
			status: 'unavailable',
			reason: 'disposing',
		});
	});

	test('/healthz stays 200 while disposing', () => {
		const answer = probeAnswer(
			health,
			{ active: undefined, closed: true },
			ask('/healthz'),
		);
		expect(answer?.status).toBe(200);
	});

	test('other methods are refused, other paths are not probes', () => {
		const state = { active: {} as never, closed: false };
		expect(probeAnswer(health, state, ask('/readyz', 'POST'))?.status).toBe(
			405,
		);
		expect(probeAnswer(health, state, ask('/graphql'))).toBeUndefined();
		expect(probeAnswer(undefined, state, ask('/readyz'))).toBeUndefined();
	});
});

describe('a router that serves with health on', () => {
	test('/readyz is 503 before the first generation, then 200; /healthz is 200 throughout', async () => {
		let release: () => void = () => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const subgraph = serveRaw(async () => {
			await gate;
			return Response.json({ data: { _service: { sdl: USERS } } });
		});
		await using router = createRouter({
			subgraphs: { users: { url: subgraph.url } },
			health: true,
			onUnexpected: false,
		});
		const server = router.serve({ port: 0, hostname: '127.0.0.1' });
		try {
			const early = await fetch(url(server, '/readyz'));
			expect(early.status).toBe(503);
			expect(await early.json()).toEqual({
				status: 'unavailable',
				reason: 'starting',
			});
			expect((await fetch(url(server, '/healthz'))).status).toBe(200);
			expect((await fetch(url(server, '/graphql'))).status).toBe(503);
			release();
			await router.ready;
			const ready = await fetch(url(server, '/readyz'));
			expect(ready.status).toBe(200);
			expect(ready.headers.get('cache-control')).toBe('no-store');
			const head = await fetch(url(server, '/healthz'), { method: 'HEAD' });
			expect(head.status).toBe(200);
		} finally {
			release();
			await server.stop(true);
			await subgraph.stop();
		}
	});

	test('the probes are off by default: serve needs a started router', () => {
		const router = createRouter({
			subgraphs: { users: { url: 'http://users.local/graphql', sdl: USERS } },
		});
		expect(() => router.serve({ port: 0 })).toThrow(GraxiaConfigError);
		return router.dispose();
	});
});
