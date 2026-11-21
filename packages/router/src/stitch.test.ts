import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { GraxiaConfigError } from '@softistx/graxia';
import { parse } from 'graphql';
import { createRouter } from './create-router';
import { createHttpExecutor } from './executor/http';
import { type Fixture, startFixture } from './fixtures.test-util';
import { createGeneration } from './generation';
import { DEFAULT_SUBGRAPH_TIMEOUT_MS } from './options';
import { stitchSupergraph } from './stitch';

let fx: Fixture;

beforeAll(async () => {
	fx = await startFixture();
});
afterAll(() => fx.stop());

/** The error `createRouter` throws for these options. */
function refusal(options: Record<string, unknown>): Error {
	try {
		createRouter({ supergraph: fx.supergraphSdl, ...options });
	} catch (error) {
		return error as Error;
	}
	throw new Error('createRouter accepted the options');
}

describe('the subgraphs of a supergraph', () => {
	test('are read with their composed name and url', () => {
		const { subgraphs } = stitchSupergraph(
			{ supergraph: fx.supergraphSdl },
			true,
		);
		expect(subgraphs).toEqual(
			(['products', 'reviews', 'users'] as const).map((name) => ({
				name,
				url: fx.urls[name],
				timeoutMs: DEFAULT_SUBGRAPH_TIMEOUT_MS,
			})),
		);
	});

	test('take the url and the timeout of the subgraphs option', () => {
		const { subgraphs } = stitchSupergraph(
			{
				supergraph: fx.supergraphSdl,
				subgraphTimeoutMs: 5_000,
				subgraphs: {
					users: { url: 'http://users.internal/graphql' },
					reviews: { timeoutMs: 200 },
				},
			},
			true,
		);
		expect(subgraphs).toEqual([
			{ name: 'products', url: fx.urls.products, timeoutMs: 5_000 },
			{ name: 'reviews', url: fx.urls.reviews, timeoutMs: 200 },
			{ name: 'users', url: 'http://users.internal/graphql', timeoutMs: 5_000 },
		]);
	});
});

describe('a generation', () => {
	test('is identified by the hash of its supergraph', async () => {
		const generation = createGeneration({ supergraph: fx.supergraphSdl }, true);
		expect(generation.id).toBe(
			new Bun.CryptoHasher('sha256').update(fx.supergraphSdl).digest('hex'),
		);
		expect(generation.graxia.schema).toBe(generation.schema);
		await generation.graxia.dispose();
	});
});

describe('createRouter refuses what it cannot serve, with a GraxiaConfigError', () => {
	test.each([
		['no supergraph', { supergraph: '' }, 'needs the supergraph option'],
		[
			'a supergraph that is not SDL',
			{ supergraph: 'type Query {' },
			'not valid GraphQL SDL',
		],
		[
			'the schema of one subgraph',
			{ supergraph: 'type Query { me: String }' },
			'is not a supergraph',
		],
		[
			'an override for a subgraph it does not have',
			{ subgraphs: { billing: { url: 'http://billing/graphql' } } },
			'names "billing", which the supergraph does not have. Its subgraphs are: products, reviews, users.',
		],
		[
			'a url that is not one',
			{ subgraphs: { users: { url: 'users:4001' } } },
			'The users subgraph has no usable url',
		],
		[
			'a zero timeout',
			{ subgraphTimeoutMs: 0 },
			'subgraphTimeoutMs must be a positive number',
		],
		[
			'a negative subgraph timeout',
			{ subgraphs: { users: { timeoutMs: -1 } } },
			'subgraphs.users.timeoutMs must be a positive number',
		],
	])('%s', (_, options, message) => {
		const error = refusal(options);
		expect(error).toBeInstanceOf(GraxiaConfigError);
		expect(error.message).toContain(message);
	});

	test('a subgraph composed without a url needs one in the subgraphs option', () => {
		const supergraph = fx.supergraphSdl.replace(fx.urls.users, '');
		expect(() => createRouter({ supergraph })).toThrow(
			'The users subgraph has no usable url ("")',
		);
		const router = createRouter({
			supergraph,
			subgraphs: { users: { url: fx.urls.users } },
		});
		expect(router.schema.getQueryType()?.getFields()['me']).toBeDefined();
	});
});

describe('the HTTP executor', () => {
	test('refuses a subscription for now, without calling the subgraph', async () => {
		const executor = createHttpExecutor({
			subgraph: 'users',
			url: fx.urls.users,
			timeoutMs: 1_000,
			exposeErrors: true,
		});
		const before = fx.calls.length;
		const call = Promise.resolve().then(() =>
			executor({
				document: parse('subscription { tick }'),
				operationType: 'subscription' as never,
			}),
		);
		expect(call).rejects.toMatchObject({
			extensions: { code: 'SUBSCRIPTION_NOT_SUPPORTED' },
		});
		await call.catch(() => {});
		expect(fx.calls.length).toBe(before);
	});

	test('runs without an abort signal when stitching gives no info', async () => {
		const executor = createHttpExecutor({
			subgraph: 'users',
			url: fx.urls.users,
			timeoutMs: 1_000,
			exposeErrors: true,
		});
		const result = await executor({ document: parse('{ me { id } }') });
		expect(result).toEqual({ data: { me: { id: 'u1' } } });
	});
});
