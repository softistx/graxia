import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createRouter } from '../create-router';
import { defineRouterPlugin } from '../plugins/define';
import { supergraphFile, until } from '../supergraph/versions.test-util';
import {
	callTool,
	DOCUMENTS as documents,
	rpc,
	startSubgraphs,
	type Subgraphs,
} from './fixtures.test-util';
import { routerMcp } from './router-mcp';

let subgraphs: Subgraphs;
let supergraph: string;
let v2: string;
beforeAll(async () => {
	subgraphs = startSubgraphs();
	supergraph = await subgraphs.compose();
	v2 = await subgraphs.compose('extra: Int');
});
afterAll(() => subgraphs.stop());

/** A router whose subgraph requests wait for `release()`, with its supergraph file. */
async function heldRouter() {
	const dir = await supergraphFile(supergraph);
	let release = () => {};
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	let reached = false;
	const hold = defineRouterPlugin({
		name: 'hold',
		onSubgraphRequest: async () => {
			reached = true;
			await gate;
		},
	});
	const router = createRouter({
		supergraph: { file: dir.file, watch: false },
		plugins: [hold],
	});
	return { dir, router, release, reached: () => reached };
}

describe('retiring tools', () => {
	test('the replaced tools are disposed after drainMs, not before', async () => {
		const dir = await supergraphFile(supergraph);
		await using router = createRouter({
			supergraph: { file: dir.file, watch: false },
		});
		const mcp = routerMcp(router, {
			name: 'shop',
			drainMs: 50,
			operations: { documents },
		});
		await mcp.ready;
		await dir.replace(v2);
		await router.reload();
		expect((await mcp.refresh()).changed).toBe(true);
		// Still answering on the new tools while the old ones drain, then quiet.
		const { result } = await callTool(mcp, 'product_names', {});
		expect(result.structuredContent.data.products).toHaveLength(3);
		await Bun.sleep(120);
		expect((await callTool(mcp, 'product_names', {})).response.status).toBe(
			200,
		);
		await mcp.dispose();
		await dir.remove();
	});

	test('dispose() while tools are retiring ends them and stops their timers', async () => {
		const { dir, router, release, reached } = await heldRouter();
		const mcp = routerMcp(router, {
			name: 'shop',
			drainMs: 60_000,
			operations: { documents },
		});
		await mcp.ready;
		const running = callTool(mcp, 'product_names', {});
		await until(reached);
		await dir.replace(v2);
		await router.reload();
		await mcp.refresh();
		release();
		await running;
		await mcp.dispose();
		expect((await mcp.fetch(rpc('tools/list'))).status).toBe(503);
		await router[Symbol.asyncDispose]();
		await dir.remove();
	});
});
