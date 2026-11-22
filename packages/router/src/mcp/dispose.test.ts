import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createRouter } from '../create-router';
import { ON_DISPOSE, type Teardown } from '../dispose-hooks';
import { defineRouterPlugin } from '../plugins/define';
import {
	bodyOf,
	rpc,
	type Subgraphs,
	startSubgraphs,
	toolNames,
} from './fixtures.test-util';
import { routerMcp } from './router-mcp';

let subgraphs: Subgraphs;
let supergraph: string;
beforeAll(async () => {
	subgraphs = startSubgraphs();
	supergraph = await subgraphs.compose();
});
afterAll(() => subgraphs.stop());

describe('disposing the router', () => {
	test('router.dispose() tears routerMcp down: its endpoint answers 503', async () => {
		const router = createRouter({ supergraph });
		const mcp = routerMcp(router, { name: 'shop' });
		await mcp.ready;
		expect(await toolNames(mcp)).toContain('graphql_query');
		await router.dispose();
		const response = await mcp.fetch(rpc('tools/list'));
		expect(response.status).toBe(503);
		expect((await bodyOf(response)).error.data.fix).toContain('Retry');
	});

	test('disposing mcp by hand first, then the router, does not throw', async () => {
		const router = createRouter({ supergraph });
		const mcp = routerMcp(router, { name: 'shop' });
		await mcp.ready;
		await mcp.dispose();
		await router.dispose();
		expect((await mcp.fetch(rpc('tools/list'))).status).toBe(503);
	});

	test('disposing mcp twice, or after the router, is safe', async () => {
		const router = createRouter({ supergraph });
		const mcp = routerMcp(router, { name: 'shop' });
		await mcp.ready;
		await router.dispose();
		await mcp.dispose();
		await mcp.dispose();
		await router.dispose();
	});

	test('an mcp that was built on a router still composing is disposed with it', async () => {
		const router = createRouter({ supergraph });
		const mcp = routerMcp(router, { name: 'shop' });
		await router.dispose();
		expect((await mcp.fetch(rpc('tools/list'))).status).toBe(503);
	});

	test('every routerMcp on the router is disposed', async () => {
		await using router = createRouter({ supergraph });
		const first = routerMcp(router, { name: 'one' });
		const second = routerMcp(router, { name: 'two' });
		await Promise.all([first.ready, second.ready]);
		await router.dispose();
		expect((await first.fetch(rpc('tools/list'))).status).toBe(503);
		expect((await second.fetch(rpc('tools/list'))).status).toBe(503);
	});
	describe('when a teardown fails', () => {
		const register = (router: object, teardown: Teardown) =>
			(router as { [ON_DISPOSE]: (teardown: Teardown) => () => void })[
				ON_DISPOSE
			](teardown);

		test('dispose() rejects with its error and the router is closed', async () => {
			const router = createRouter({ supergraph });
			const mcp = routerMcp(router, { name: 'shop' });
			await mcp.ready;
			const failure = new Error('teardown failed');
			register(router, () => {
				throw failure;
			});
			await expect(router.dispose()).rejects.toBe(failure);
			expect((await mcp.fetch(rpc('tools/list'))).status).toBe(503);
			expect(
				(await router.fetch(new Request('http://router/graphql'))).status,
			).toBe(503);
		});

		test('the teardown error wins over a failing close', async () => {
			const closeFailure = new Error('plugin dispose failed');
			const router = createRouter({
				supergraph,
				plugins: [
					defineRouterPlugin({
						name: 'failing-dispose',
						onDispose: () => {
							throw closeFailure;
						},
					}),
				],
			});
			await router.ready;
			await expect(router.dispose()).rejects.toBe(closeFailure);

			const other = createRouter({
				supergraph,
				plugins: [
					defineRouterPlugin({
						name: 'failing-dispose',
						onDispose: () => {
							throw closeFailure;
						},
					}),
				],
			});
			await other.ready;
			const failure = new Error('teardown failed');
			register(other, async () => {
				throw failure;
			});
			await expect(other.dispose()).rejects.toBe(failure);
		});

		test('with two failing teardowns, the first registered wins, and both ran', async () => {
			const router = createRouter({ supergraph });
			const first = new Error('first');
			const second = new Error('second');
			let secondRan = false;
			register(router, () => {
				throw first;
			});
			register(router, () => {
				secondRan = true;
				throw second;
			});
			await expect(router.dispose()).rejects.toBe(first);
			expect(secondRan).toBe(true);
		});
	});

	test('two concurrent dispose() calls both settle and the mcp is stopped', async () => {
		const router = createRouter({ supergraph });
		const mcp = routerMcp(router, { name: 'shop' });
		await mcp.ready;
		await Promise.all([router.dispose(), router.dispose()]);
		expect((await mcp.fetch(rpc('tools/list'))).status).toBe(503);
	});

	test('a routerMcp created on a router already disposed of is stopped', async () => {
		const router = createRouter({ supergraph });
		await router.ready;
		await router.dispose();
		const mcp = routerMcp(router, { name: 'late' });
		// Stopped by the hook alone: no `mcp.dispose()` here.
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect((await mcp.fetch(rpc('tools/list'))).status).toBe(503);
	});
});
