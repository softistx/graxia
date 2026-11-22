import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { composeSupergraph } from '@softistx/graxia-federation/compose';
import { createRouter } from '../create-router';
import { supergraphFile } from '../supergraph/versions.test-util';
import {
	callTool,
	catalogue,
	REVIEWS,
	DOCUMENTS as documents,
	startSubgraphs,
	type Subgraphs,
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

describe('tags on every kind of node', () => {
	test('a @tag on an extension node still gates its field', async () => {
		const composed = await composeSupergraph([
			{
				name: 'catalogue',
				url: subgraphs.catalogue.url,
				typeDefs: `${catalogue()}\nextend type Query { audit: String @tag(name: "staff") }`,
			},
			{ name: 'reviews', url: subgraphs.reviews.url, typeDefs: REVIEWS },
		]);
		if (!composed.ok) throw new Error('The fixture does not compose.');
		await using router = createRouter({ supergraph: composed.supergraphSdl });
		const mcp = routerMcp(router, {
			name: 'shop',
			tags: true,
			can: () => () => false,
		});
		const schema = JSON.stringify(
			(await callTool(mcp, 'graphql_schema', { types: ['Query'] })).result,
		);
		expect(schema).toContain('products');
		expect(schema).not.toContain('audit');
		await mcp.dispose();
	});

	test('an @inaccessible field stays absent with tags: true, even for a caller who may see every tag', async () => {
		await using router = createRouter({ supergraph });
		const mcp = routerMcp(router, {
			name: 'shop',
			tags: true,
			can: () => () => true,
		});
		const schema = JSON.stringify(
			(await callTool(mcp, 'graphql_schema', { types: ['Query'] })).result,
		);
		expect(schema).toContain('secret');
		expect(schema).not.toContain('internalCost');
		const refused = await callTool(mcp, 'graphql_query', {
			query: '{ internalCost }',
		});
		expect(refused.result.isError).toBe(true);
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
	test('a typed call after a swap runs on the new generation, still strict', async () => {
		const dir = await supergraphFile(supergraph);
		const v2 = await subgraphs.compose('extra: Int');
		await using router = createRouter({
			supergraph: { file: dir.file, watch: false },
			trustedDocuments: { manifest: documents, mode: 'strict' },
		});
		const mcp = routerMcp(router, { name: 'shop', operations: { documents } });
		await mcp.ready;
		await dir.replace(v2);
		await router.reload();
		const ok = await callTool(mcp, 'product_names', {});
		expect(ok.result.structuredContent.data.products).toHaveLength(3);
		expect(mcp.supergraphId).toBe(router.supergraph.id);
		const refused = await callTool(mcp, 'graphql_query', {
			query: '{ products { id } }',
		});
		expect(refused.result.structuredContent.errors[0].extensions.code).toBe(
			'PERSISTED_QUERY_ONLY',
		);
		await mcp.dispose();
		await dir.remove();
	});
});

