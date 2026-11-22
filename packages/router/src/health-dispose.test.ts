import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createRouter } from './create-router';
import { type Fixture, startFixture } from './fixtures.test-util';

let fx: Fixture;
beforeAll(async () => {
	fx = await startFixture();
});
afterAll(() => fx.stop());

describe('a router with health on that is disposed of', () => {
	test('answers /readyz 503 disposing while a request is in flight, then stops listening', async () => {
		fx.knobs.slowMs = 600;
		const router = createRouter({
			supergraph: fx.supergraphSdl,
			health: { drainDelayMs: 400 },
			onUnexpected: false,
		});
		await router.ready;
		const server = router.serve({ port: 0, hostname: '127.0.0.1' });
		const at = (path: string) => new URL(path, server.url);
		const inFlight = fetch(at('/graphql'), {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ query: '{ slow }' }),
		});
		await Bun.sleep(100);
		const disposed = router.dispose();
		await Bun.sleep(50);
		const probe = await fetch(at('/readyz'));
		expect(probe.status).toBe(503);
		expect(await probe.json()).toEqual({
			status: 'unavailable',
			reason: 'disposing',
		});
		expect((await fetch(at('/healthz'))).status).toBe(200);
		const answer = await inFlight;
		expect(answer.status).toBe(200);
		expect(await answer.json()).toMatchObject({
			data: { slow: expect.any(String) },
		});
		await disposed;
		await expect(fetch(at('/readyz'))).rejects.toThrow();
	});

	test('drainDelayMs: 0 closes the listener at once', async () => {
		const router = createRouter({
			supergraph: fx.supergraphSdl,
			health: { drainDelayMs: 0 },
			onUnexpected: false,
		});
		await router.ready;
		const server = router.serve({ port: 0, hostname: '127.0.0.1' });
		const probe = new URL('/readyz', server.url);
		expect((await fetch(probe)).status).toBe(200);
		await router.dispose();
		await expect(fetch(probe)).rejects.toThrow();
	});
});
