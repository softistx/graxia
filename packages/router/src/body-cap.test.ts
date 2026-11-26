import { afterAll, describe, expect, test } from 'bun:test';
import { createRouter } from './create-router';
import { inProcessFixture } from './in-process.test-util';

const fx = inProcessFixture();
afterAll(() => fx.dispose());

describe('the SDL read at composition is capped too', () => {
	test('a subgraph cap too small for its SDL fails the start', async () => {
		const router = createRouter({
			subgraphs: { users: { app: fx.users, maxResponseBytes: 20 } },
		});
		await expect(router.ready).rejects.toThrow(/maxResponseBytes \(20 bytes\)/);
		await router.dispose();
	});

	test('so does the router-wide cap', async () => {
		const router = createRouter({
			subgraphs: { users: fx.users },
			subgraphMaxResponseBytes: 20,
		});
		await expect(router.ready).rejects.toThrow(/maxResponseBytes \(20 bytes\)/);
		await router.dispose();
	});
});
