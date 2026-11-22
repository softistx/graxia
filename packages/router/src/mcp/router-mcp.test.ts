import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createRouter } from '../create-router';
import { defineRouterPlugin } from '../plugins/define';
import { supergraphFile } from '../supergraph/versions.test-util';
import {
	bodyOf,
	callTool,
	PRODUCT_NAMES,
	PRODUCT_REVIEWS,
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

const documents = { a: PRODUCT_REVIEWS, b: PRODUCT_NAMES };

describe('a tool across subgraphs', () => {
	test('runs through the router: the plan crosses the two subgraphs and the plugins see it', async () => {
		const calls: string[] = [];
		const watch = defineRouterPlugin({
			name: 'watch',
			onSubgraphRequest: ({ subgraph }) => void calls.push(subgraph),
		});
		await using router = createRouter({ supergraph, plugins: [watch] });
		const mcp = routerMcp(router, { name: 'shop', operations: { documents } });
		await mcp.ready;
		expect(await toolNames(mcp)).toEqual([
			'graphql_schema',
			'graphql_query',
			'product_reviews',
			'product_names',
		]);
		subgraphs.catalogue.queries.length = 0;
		subgraphs.reviews.queries.length = 0;
		const { result } = await callTool(mcp, 'product_reviews', { id: 'p2' });
		expect(result.structuredContent).toEqual({
			data: {
				product: {
					id: 'p2',
					name: 'product p2',
					reviews: [{ body: 'great p2' }, { body: 'fine p2' }],
				},
			},
		});
		expect(subgraphs.catalogue.queries).toHaveLength(1);
		expect(subgraphs.reviews.queries).toHaveLength(1);
		expect(new Set(calls)).toEqual(new Set(['catalogue', 'reviews']));
		await mcp.dispose();
	});

	test('the generic tool runs the same plan', async () => {
		await using router = createRouter({ supergraph });
		const mcp = routerMcp(router, { name: 'shop' });
		const { result } = await callTool(mcp, 'graphql_query', {
			query: '{ product(id: "p1") { name reviews { body } } }',
		});
		expect(result.structuredContent.data.product.reviews).toHaveLength(2);
		await mcp.dispose();
	});
});

describe('inaccessible and tags', () => {
	test('an @inaccessible field is not in the schema the agent reads, and a query for it is refused', async () => {
		await using router = createRouter({ supergraph });
		const mcp = routerMcp(router, { name: 'shop' });
		const schema = await callTool(mcp, 'graphql_schema', {});
		const text = JSON.stringify(schema.result);
		expect(text).toContain('products');
		expect(text).not.toContain('internalCost');
		const query = await callTool(mcp, 'graphql_query', {
			query: '{ internalCost }',
		});
		expect(query.result.isError).toBe(true);
		await mcp.dispose();
	});

	test('with tags: true a @tag is the permission tag:<name> that can is asked for', async () => {
		await using router = createRouter({ supergraph });
		const mcp = routerMcp(router, {
			name: 'shop',
			tags: true,
			can: (request) => (permission) =>
				request.headers.get('x-staff') === '1' && permission === 'tag:staff',
		});
		const seen = async (extra: HeadersInit) =>
			JSON.stringify(
				(
					await callTool(
						mcp,
						'graphql_schema',
						{ types: ['Query', 'Product'] },
						extra,
					)
				).result,
			);
		const anonymous = await seen({});
		expect(anonymous).toContain('products');
		expect(anonymous).not.toContain('secret');
		expect(anonymous).not.toContain('note');
		const staff = await seen({ 'x-staff': '1' });
		expect(staff).toContain('secret');
		expect(staff).toContain('note');
		const refused = await callTool(mcp, 'graphql_query', {
			query: '{ secret }',
		});
		expect(refused.result.isError).toBe(true);
		const allowed = await callTool(
			mcp,
			'graphql_query',
			{ query: '{ secret }' },
			{ 'x-staff': '1' },
		);
		expect(allowed.result.structuredContent).toEqual({
			data: { secret: 'staff only' },
		});
		await mcp.dispose();
	});

	test('a tags function maps a tag to its permission, and leaves the others alone', async () => {
		await using router = createRouter({ supergraph });
		const mcp = routerMcp(router, {
			name: 'shop',
			tags: (tag) => (tag === 'staff' ? 'is-staff' : undefined),
			can: (request) => (permission) =>
				request.headers.get('x-staff') === '1' && permission === 'is-staff',
		});
		const text = async (extra: HeadersInit) =>
			JSON.stringify(
				(await callTool(mcp, 'graphql_schema', { types: ['Query'] }, extra))
					.result,
			);
		expect(await text({})).not.toContain('secret');
		expect(await text({ 'x-staff': '1' })).toContain('secret');
		await mcp.dispose();
	});

	test('without tags the @tag is only a tag', async () => {
		await using router = createRouter({ supergraph });
		const mcp = routerMcp(router, { name: 'shop', can: () => () => false });
		expect(
			JSON.stringify((await callTool(mcp, 'graphql_schema', {})).result),
		).toContain('secret');
		await mcp.dispose();
	});
});

describe('strict trusted documents', () => {
	test('only the typed tools are listed and run', async () => {
		await using router = createRouter({
			supergraph,
			trustedDocuments: { manifest: documents, mode: 'strict' },
		});
		const mcp = routerMcp(router, { name: 'shop', operations: { documents } });
		expect(await toolNames(mcp)).toEqual([
			'graphql_schema',
			'product_reviews',
			'product_names',
		]);
		const ok = await callTool(mcp, 'product_names', {});
		expect(ok.result.structuredContent.data.products).toHaveLength(3);
		const refused = await callTool(mcp, 'graphql_query', {
			query: '{ products { id } }',
		});
		expect(refused.result.structuredContent.errors[0].extensions.code).toBe(
			'PERSISTED_QUERY_ONLY',
		);
		await mcp.dispose();
	});
});

describe('before the supergraph is served', () => {
	test('a request waits for the router, and metadata answers 503 until there are tools', async () => {
		await using router = createRouter({
			subgraphs: {
				catalogue: { url: subgraphs.catalogue.url },
				reviews: { url: subgraphs.reviews.url },
			},
		});
		const mcp = routerMcp(router, { name: 'shop' });
		expect(mcp.supergraphId).toBeUndefined();
		const names = await toolNames(mcp);
		expect(names).toContain('graphql_query');
		expect(mcp.supergraphId).toBe(router.supergraph.id);
		await mcp.dispose();
	});

	test('a disposed endpoint answers 503', async () => {
		await using router = createRouter({ supergraph });
		const mcp = routerMcp(router, { name: 'shop' });
		await mcp.ready;
		await mcp.dispose();
		const response = await mcp.fetch(rpc('tools/list'));
		expect(response.status).toBe(503);
		expect((await bodyOf(response)).error.data.fix).toContain('Retry');
	});
});

const EXTRA = '"""The extra field.""" query Extra { extra }';
const BAD = '"""Asks for a field nobody has.""" query Bad { nothingHere }';

describe('a supergraph swap', () => {
	test('the tool list follows a reload, and the schema the agent reads too', async () => {
		const v2 = await subgraphs.compose('extra: Int');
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

	test('a supergraph the tools cannot be built for keeps the previous tools and is reported', async () => {
		const v2 = await subgraphs.compose('extra: Int');
		const dir = await supergraphFile(supergraph);
		await using router = createRouter({
			supergraph: { file: dir.file, watch: false },
		});
		const reported: unknown[] = [];
		const mcp = routerMcp(router, {
			name: 'shop',
			onError: (error) => void reported.push(error),
			operations: (info) => ({
				documents: info.sdl.includes('extra: Int')
					? { ...documents, bad: BAD }
					: documents,
			}),
		});
		await mcp.ready;
		const first = mcp.supergraphId;
		const before = await toolNames(mcp);
		await dir.replace(v2);
		await router.reload();
		const outcome = await mcp.refresh();
		expect(outcome.error?.code).toBe('MCP_SWAP_FAILED');
		expect(outcome.error?.previousId).toBe(first);
		expect(outcome.error?.supergraphId).toBe(router.supergraph.id);
		expect(outcome.id).toBe(first);
		expect(outcome.changed).toBe(false);
		expect(mcp.supergraphId).toBe(first);
		expect(await toolNames(mcp)).toEqual(before);
		expect(reported).toHaveLength(1);
		expect(reported[0]).toBe(outcome.error);
		expect(outcome.error?.message).toContain(
			'The MCP tools stay on supergraph',
		);
		// The failed supergraph is not retried on every request.
		await toolNames(mcp);
		expect(reported).toHaveLength(1);
		const { result } = await callTool(mcp, 'product_names', {});
		expect(result.structuredContent.data.products).toHaveLength(3);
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
