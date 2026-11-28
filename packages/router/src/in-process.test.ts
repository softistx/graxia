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
import {
	forbidSockets,
	type InProcessFixture,
	inProcessFixture,
} from './in-process.test-util';

// The S38 scenarios, over three apps of this process: any socket is a failure.
let fx: InProcessFixture;
let router: Router;
let allowSockets: () => void;

beforeAll(async () => {
	allowSockets = forbidSockets();
	fx = inProcessFixture();
	router = createRouter({
		subgraphs: { users: fx.users, products: fx.products, reviews: fx.reviews },
		onUnexpected: false,
	});
	await router.ready;
});
beforeEach(() => fx.reset());
afterAll(async () => {
	await router.dispose();
	await fx.dispose();
	allowSockets();
});

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const sent = () =>
	fx.calls.map((call) => `${call.subgraph}: ${oneLine(call.query)}`);

describe('composition at start', () => {
	test('each SDL is read with one { _service { sdl } } per app', async () => {
		const apps = inProcessFixture();
		await using composed = createRouter({
			subgraphs: { users: apps.users, reviews: apps.reviews },
		});
		await composed.ready;
		expect(
			apps.calls.map((call) => `${call.subgraph}: ${call.query}`).sort(),
		).toEqual(['reviews: { _service { sdl } }', 'users: { _service { sdl } }']);
		await apps.dispose();
	});

	test('schema is the public API of the composed supergraph', () => {
		const sdl = printSchema(router.schema);
		expect(sdl).toContain('type User {');
		expect(sdl).toContain('reviews: [Review!]!');
		expect(sdl).not.toContain('join__');
		expect(sdl).not.toContain('_service');
	});
});

describe('forwarded createGraxia options', () => {
	test.each([
		['path', { path: 'graphql' }, /path must start with "\/"/],
		['limits', { limits: { bodyBytes: 0 } }, /limits\.bodyBytes/],
	])(
		'a bad %s throws from createRouter, not from ready',
		(_n, bad, message) => {
			const apps = inProcessFixture();
			expect(() =>
				createRouter({
					subgraphs: { users: apps.users, reviews: apps.reviews },
					onUnexpected: false,
					...bad,
				}),
			).toThrow(message);
		},
	);
});

describe('forwarded options over a supergraph file', () => {
	test('a bad option throws from createRouter', () => {
		expect(() =>
			createRouter({
				supergraph: { file: '/nonexistent/supergraph.graphql' },
				onUnexpected: false,
				path: 'graphql',
			}),
		).toThrow(/path must start with "\/"/);
	});
});

describe('queries', () => {
	test('a query that crosses the three apps is answered as one', async () => {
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

	test('the entities of one type go to their app in one _entities call per tick', async () => {
		await router.execute({
			document: '{ products { id reviews { author { name } } } }',
		});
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

	test('root fields of several apps are fetched from each, variables included', async () => {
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

	test('an app receives a JSON POST on its path and none of the client headers', async () => {
		const client = createTestClient(router);
		const { data } = await client.query('{ me { name } }', {
			headers: { authorization: 'Bearer secret', cookie: 'sid=1' },
		});
		expect(data).toEqual({ me: { name: 'Ada' } });
		expect(fx.urls).toEqual(['http://graxia.local/graphql']);
		const headers = fx.calls[0]?.headers;
		expect(headers?.get('content-type')).toBe('application/json');
		expect(headers?.get('accept')).toBe(
			'application/graphql-response+json, application/json',
		);
		expect(headers?.get('authorization')).toBeNull();
		expect(headers?.get('cookie')).toBeNull();
		expect(headers?.get('x-graxia-subgraph-token')).toBeNull();
	});
});

describe('mutations', () => {
	test('root fields run one after the other, across apps', async () => {
		fx.knobs.renameDelayMs = 40;
		const result = await router.execute({
			document:
				'mutation { rename(id: "u1", name: "Zed") { name } setPrice(id: "p1", price: 3) { price } }',
		});
		expect(result).toEqual({
			data: { rename: { name: 'Zed' }, setPrice: { price: 3 } },
		});
		expect(fx.log).toEqual(['rename:start', 'rename:end', 'setPrice']);
		expect(fx.calls.map((call) => call.subgraph)).toEqual([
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

	test('the router does not dispose the apps it was given', async () => {
		const apps = inProcessFixture();
		const short = createRouter({ subgraphs: { users: apps.users } });
		await short.ready;
		await short.dispose();
		await expect(
			short.execute({ document: '{ me { name } }' }),
		).rejects.toThrow();
		const response = await apps.users.fetch(
			new Request('http://graxia.local/graphql', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ query: '{ me { name } }' }),
			}),
		);
		expect(await response.json()).toEqual({ data: { me: { name: 'Ada' } } });
		await apps.dispose();
	});
});
