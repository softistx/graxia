import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from 'bun:test';
import { createTestClient } from '@softistx/graxia/testing';
import { printSchema } from 'graphql';
import { createRouter, type Router } from './create-router';
import { type Fixture, startFixture } from './fixtures.test-util';

let fx: Fixture;
let router: Router;

beforeAll(async () => {
	fx = await startFixture();
	router = createRouter({ supergraph: fx.supergraphSdl, onUnexpected: false });
});
beforeEach(() => fx.reset());
afterAll(async () => {
	await router.dispose();
	await fx.stop();
});

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const sent = () =>
	fx.calls.map((call) => `${call.subgraph}: ${oneLine(call.query)}`);

describe('queries', () => {
	test('a query that crosses the three subgraphs is answered as one', async () => {
		const result = await router.execute({
			document: '{ products { id name reviews { body author { name } } } }',
		});
		expect(result.errors).toBeUndefined();
		expect(result.data?.['products'][0]).toEqual({
			id: 'p1',
			name: 'product p1',
			reviews: [
				{ body: 'review r1', author: { name: 'Ada' } },
				{ body: 'review r2', author: { name: 'Grace' } },
			],
		});
		expect(result.data?.['products']).toHaveLength(3);
	});

	test('the entities of one type go to their subgraph in one _entities call per tick', async () => {
		await router.execute({
			document: '{ products { id reviews { author { name } } } }',
		});
		// Three products and four reviews by two authors: one call per subgraph, not one per row.
		expect(sent()).toEqual([
			'products: { products { __typename id } }',
			expect.stringMatching(/^reviews: query .*_entities.*\.\.\. on Product/),
			expect.stringMatching(/^users: query .*_entities.*\.\.\. on User/),
		]);
		expect(fx.calls[1]?.variables?.['representations']).toEqual([
			{ __typename: 'Product', id: 'p1' },
			{ __typename: 'Product', id: 'p2' },
			{ __typename: 'Product', id: 'p3' },
		]);
		expect(fx.calls[2]?.variables?.['representations']).toEqual([
			{ __typename: 'User', id: 'u1' },
			{ __typename: 'User', id: 'u2' },
		]);
	});

	test('root fields of several subgraphs are fetched from each, variables included', async () => {
		const result = await router.execute({
			document:
				'query Both($skip: Boolean!) { me { name } latestReview @skip(if: $skip) { body } }',
			variables: { skip: false },
		});
		expect(result).toEqual({
			data: { me: { name: 'Ada' }, latestReview: { body: 'review r1' } },
		});
		expect(fx.calls.map((call) => call.subgraph).sort()).toEqual([
			'reviews',
			'users',
		]);
	});

	test('a subgraph receives a JSON POST and none of the client headers', async () => {
		const client = createTestClient(router);
		const { data } = await client.query('{ me { name } }', {
			headers: { authorization: 'Bearer secret', cookie: 'sid=1' },
		});
		expect(data).toEqual({ me: { name: 'Ada' } });
		const headers = fx.calls[0]?.headers;
		expect(headers?.get('content-type')).toBe('application/json');
		expect(headers?.get('accept')).toBe(
			'application/graphql-response+json, application/json',
		);
		expect(headers?.get('authorization')).toBeNull();
		expect(headers?.get('cookie')).toBeNull();
	});
});

describe('mutations', () => {
	const TWO =
		'mutation { rename(id: "u1", name: "Zed") { name } setPrice(id: "p1", price: 3) { price } }';

	test('root fields run one after the other, across subgraphs', async () => {
		// The first mutation is slow: run in parallel, setPrice would land before it ends.
		fx.knobs.renameDelayMs = 40;
		const result = await router.execute({ document: TWO });
		expect(result).toEqual({
			data: { rename: { name: 'Zed' }, setPrice: { price: 3 } },
		});
		expect(fx.log).toEqual(['rename:start', 'rename:end', 'setPrice']);
		expect(sent().map((line) => line.split(':')[0])).toEqual([
			'users',
			'products',
		]);
	});

	test('a mutation result reads its other fields through the entity', async () => {
		const result = await router.execute({
			document:
				'mutation { setPrice(id: "p2", price: 7) { price reviews { body } } }',
		});
		expect(result).toEqual({
			data: { setPrice: { price: 7, reviews: [{ body: 'review r3' }] } },
		});
	});
});

describe('the router is a graxia instance', () => {
	test('it has the members of what createGraxia returns', () => {
		for (const member of [
			'fetch',
			'execute',
			'serve',
			'upgrade',
			'isUpgrade',
			'dispose',
		] as const)
			expect(router[member]).toBeFunction();
		expect(router[Symbol.asyncDispose]).toBeFunction();
		expect(router.ready).toBeInstanceOf(Promise);
		expect(router.websocket.message).toBeFunction();
		expect(router.limits.bodyBytes).toBeGreaterThan(0);
		expect(router.trustedDocuments).toBeUndefined();
	});

	test('schema is the public API, without the federation machinery', () => {
		const sdl = printSchema(router.schema);
		expect(sdl).toContain('type User {');
		expect(sdl).toContain('reviews: [Review!]!');
		expect(sdl).not.toContain('join__');
		expect(sdl).not.toContain('_entities');
		expect(sdl).not.toContain('_service');
	});

	test('fetch answers GraphQL over HTTP on /graphql, and 404 elsewhere', async () => {
		const post = (path: string) =>
			router.fetch(
				new Request(`http://router.local${path}`, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ query: '{ me { name } }' }),
				}),
			);
		const response = await post('/graphql');
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ data: { me: { name: 'Ada' } } });
		expect((await post('/elsewhere')).status).toBe(404);
	});

	test('serve listens on a port and answers over the network', async () => {
		const server = router.serve({ hostname: '127.0.0.1', port: 0 });
		try {
			const response = await fetch(`http://127.0.0.1:${server.port}/graphql`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					query: '{ latestReview { product { name } } }',
				}),
			});
			expect(await response.json()).toEqual({
				data: { latestReview: { product: { name: 'product p1' } } },
			});
		} finally {
			await server.stop(true);
		}
	});

	test('host context reaches the context factory and the plugins', async () => {
		const seen: string[] = [];
		const typed = createRouter<{ tenant: string }>({
			supergraph: fx.supergraphSdl,
			context: ({ serverContext }) => {
				seen.push(serverContext.tenant);
				return {};
			},
		});
		const result = await typed.execute({
			document: '{ me { name } }',
			serverContext: { tenant: 'acme' },
		});
		expect(result.data).toEqual({ me: { name: 'Ada' } });
		expect(seen).toEqual(['acme']);
		await typed.dispose();
	});

	test('after dispose it refuses requests like any instance', async () => {
		const short = createRouter({ supergraph: fx.supergraphSdl });
		await short.dispose();
		await expect(
			short.execute({ document: '{ me { name } }' }),
		).rejects.toThrow();
	});
});
