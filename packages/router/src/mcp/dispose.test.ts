import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createRouter } from '../create-router';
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
});
