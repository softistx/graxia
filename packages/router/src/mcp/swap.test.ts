import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createRouter } from '../create-router';
import { defineRouterPlugin } from '../plugins/define';
import { supergraphFile, until } from '../supergraph/versions.test-util';
import {
	BAD,
	bodyOf,
	callTool,
	DOCUMENTS as documents,
	EXTRA,
	rpc,
	type Subgraphs,
	startSubgraphs,
	toolNames,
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

/** Documents that v2 (the supergraph with `extra`) cannot serve. */
const failsOnV2 = (info: { sdl: string }) => ({
	documents: info.sdl.includes('extra: Int')
		? { ...documents, bad: BAD }
		: documents,
});

describe('a supergraph swap', () => {
	test('the tool list follows a reload, and the schema the agent reads too', async () => {
		const dir = await supergraphFile(supergraph);
		await using router = createRouter({
			supergraph: { file: dir.file, watch: false },
		});
		const mcp = routerMcp(router, {
			name: 'shop',
			operations: (info) => ({
				documents: info.sdl.includes('extra: Int')
					? { ...documents, c: EXTRA }
					: documents,
			}),
		});
		await mcp.ready;
		const first = mcp.supergraphId;
		expect(await toolNames(mcp)).not.toContain('extra');
		await dir.replace(v2);
		await router.reload();
		expect(await toolNames(mcp)).toContain('extra');
		expect(mcp.supergraphId).not.toBe(first);
		expect(mcp.supergraphId).toBe(router.supergraph.id);
		expect(
			JSON.stringify((await callTool(mcp, 'graphql_schema', {})).result),
		).toContain('extra');
		await mcp.dispose();
		await dir.remove();
	});

	test('metadata follows the supergraph like fetch does', async () => {
		const dir = await supergraphFile(supergraph);
		await using router = createRouter({
			supergraph: { file: dir.file, watch: false },
		});
		const mcp = routerMcp(router, { name: 'shop', onError: false });
		await mcp.ready;
		await dir.replace(v2);
		await router.reload();
		const response = await mcp.metadata(
			new Request('http://localhost/.well-known/oauth-protected-resource'),
		);
		expect(mcp.supergraphId).toBe(router.supergraph.id);
		expect(response.status).toBeLessThan(500);
		await mcp.dispose();
		await dir.remove();
	});

	test('a failed swap fails closed: 503 with the code and the fix, reported once', async () => {
		const dir = await supergraphFile(supergraph);
		await using router = createRouter({
			supergraph: { file: dir.file, watch: false },
		});
		const reported: unknown[] = [];
		const mcp = routerMcp(router, {
			name: 'shop',
			onError: (error) => void reported.push(error),
			operations: failsOnV2,
		});
		await mcp.ready;
		const first = mcp.supergraphId;
		await dir.replace(v2);
		await router.reload();
		const response = await mcp.fetch(
			rpc('tools/call', { name: 'product_names', arguments: {} }),
		);
		expect(response.status).toBe(503);
		const { error } = await bodyOf(response);
		expect(error.data.code).toBe('MCP_SWAP_FAILED');
		expect(error.data.fix).toContain('mcp.refresh()');
		expect(mcp.supergraphId).toBeUndefined();
		expect(reported).toHaveLength(1);
		expect((reported[0] as Error).message).toContain(
			`The MCP tools of supergraph ${first?.slice(0, 8)} are stopped`,
		);
		// The failed supergraph is not retried on every request.
		await mcp.fetch(rpc('tools/list'));
		expect(reported).toHaveLength(1);
		await mcp.dispose();
		await dir.remove();
	});

	test('the 503 body keeps the cause out under maskErrors and reports it; unmasked keeps it', async () => {
		for (const masked of [true, false]) {
			const dir = await supergraphFile(supergraph);
			await using router = createRouter({
				supergraph: { file: dir.file, watch: false },
				...(masked ? {} : { maskErrors: false }),
			});
			const reported: Error[] = [];
			const mcp = routerMcp(router, {
				name: 'shop',
				onError: (error) => void reported.push(error as Error),
				operations: failsOnV2,
			});
			await mcp.ready;
			await dir.replace(v2);
			await router.reload();
			const response = await mcp.fetch(rpc('tools/list'));
			expect(response.status).toBe(503);
			const { error } = await bodyOf(response);
			expect(error.data.code).toBe('MCP_SWAP_FAILED');
			expect(error.data.fix).toContain('mcp.refresh()');
			expect(reported).toHaveLength(1);
			const [detail] = reported as [Error];
			const cause = String((detail.cause as Error).message);
			expect(cause.length).toBeGreaterThan(0);
			expect(detail.message).toContain(cause);
			if (masked) {
				expect(error.message).not.toContain(cause);
				expect(error.message).not.toContain('are stopped');
			} else {
				expect(error.message).toBe(detail.message);
			}
			await mcp.dispose();
			await dir.remove();
		}
	});

	test('a tag added by the new supergraph never passes the gate of the old tools', async () => {
		const tagged = await subgraphs.compose('ratio: Int @tag(name: "staff")');
		const dir = await supergraphFile(supergraph);
		await using router = createRouter({
			supergraph: { file: dir.file, watch: false },
		});
		const mcp = routerMcp(router, {
			name: 'shop',
			tags: true,
			can: () => (permission) => permission !== 'tag:staff',
			onError: false,
			operations: (info) => ({
				documents: info.sdl.includes('ratio: Int')
					? { ...documents, bad: BAD }
					: documents,
			}),
		});
		await mcp.ready;
		await dir.replace(tagged);
		await router.reload();
		const call = await mcp.fetch(
			rpc('tools/call', {
				name: 'graphql_query',
				arguments: { query: '{ ratio }' },
			}),
		);
		expect(call.status).toBe(503);
		expect((await bodyOf(call)).error.data.code).toBe('MCP_SWAP_FAILED');
		await mcp.dispose();
		await dir.remove();
	});

	test('a call in flight during a reload finishes on its own generation', async () => {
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
		await using router = createRouter({
			supergraph: { file: dir.file, watch: false },
			plugins: [hold],
		});
		const mcp = routerMcp(router, {
			name: 'shop',
			onError: false,
			operations: failsOnV2,
		});
		await mcp.ready;
		const running = callTool(mcp, 'product_names', {});
		await until(() => reached);
		await dir.replace(v2);
		await router.reload();
		const refused = await mcp.fetch(rpc('tools/list'));
		expect(refused.status).toBe(503);
		release();
		const { result } = await running;
		expect(result.structuredContent.data.products).toHaveLength(3);
		await mcp.dispose();
		await dir.remove();
	});

	test('refresh() recovers once the documents fit again', async () => {
		const dir = await supergraphFile(supergraph);
		await using router = createRouter({
			supergraph: { file: dir.file, watch: false },
		});
		let fixed = false;
		const mcp = routerMcp(router, {
			name: 'shop',
			onError: false,
			operations: (info) => (fixed ? { documents } : failsOnV2(info)),
		});
		await mcp.ready;
		await dir.replace(v2);
		await router.reload();
		expect((await mcp.fetch(rpc('tools/list'))).status).toBe(503);
		fixed = true;
		const outcome = await mcp.refresh();
		expect(outcome.error).toBeUndefined();
		expect(outcome.changed).toBe(true);
		expect(outcome.id).toBe(router.supergraph.id);
		expect(await toolNames(mcp)).toContain('product_names');
		await mcp.dispose();
		await dir.remove();
	});

	test('a first supergraph that cannot be served rejects ready, answers 503 and recovers on refresh', async () => {
		let bad = true;
		await using router = createRouter({ supergraph });
		const mcp = routerMcp(router, {
			name: 'shop',
			onError: false,
			operations: () => ({ documents: bad ? { bad: BAD } : documents }),
		});
		await expect(mcp.ready).rejects.toMatchObject({
			code: 'MCP_START_FAILED',
		});
		const response = await mcp.fetch(rpc('tools/list'));
		expect(response.status).toBe(503);
		expect(mcp.supergraphId).toBeUndefined();
		bad = false;
		const outcome = await mcp.refresh();
		expect(outcome.error).toBeUndefined();
		expect(outcome.changed).toBe(true);
		expect(await toolNames(mcp)).toContain('product_names');
		await mcp.dispose();
	});
});
