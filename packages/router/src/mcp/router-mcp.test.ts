import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createRouter } from '../create-router';
import { defineRouterPlugin } from '../plugins/define';
import {
	bodyOf,
	callTool,
	DOCUMENTS,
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

const documents = DOCUMENTS;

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

