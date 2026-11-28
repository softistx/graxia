import { describe, expect, test } from 'bun:test';
import { createGraxia, GraxiaConfigError } from '@softistx/graxia';
import { createSubgraphSchema } from '../create-subgraph-schema';
import {
	SUBGRAPH_TOKEN_HEADER,
	type SubgraphKey,
	signSubgraphToken,
} from '../token';
import type { SubgraphAuthOptions } from './options';
import { subgraphAuth } from './subgraph-auth';

const key: SubgraphKey = {
	kid: '2026-11',
	secret: 'graxia-test-secret-0123456789abcdef',
};
const NAME = 'products';
const BODY = JSON.stringify({ query: '{ hello }' });

const schema = createSubgraphSchema()({
	typeDefs: `
		extend schema @link(url: "https://specs.apollo.dev/federation/v2.9", import: ["@key"])
		type Query { hello: String }
	`,
	resolvers: { Query: { hello: () => 'world' } },
});

const subgraph = (options: Partial<SubgraphAuthOptions> = {}) =>
	createGraxia({
		schema,
		onUnexpected: false,
		plugins: [subgraphAuth({ name: NAME, keys: [key], ...options })],
	});

const call = async (
	graxia: ReturnType<typeof subgraph>,
	token: string,
	headers: Record<string, string>,
) => {
	const response = await graxia.fetch(
		new Request('http://subgraph.test/graphql', {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				[SUBGRAPH_TOKEN_HEADER]: token,
				...headers,
			},
			body: BODY,
		}),
	);
	const json = (await response.json()) as {
		data?: { hello?: string };
		errors?: {
			message: string;
			extensions?: { code?: string; fix?: string };
		}[];
	};
	return { status: response.status, ...json };
};

const v1 = () => signSubgraphToken({ name: NAME, key, body: BODY });
const v2 = (headers: Record<string, string>, cover: readonly string[]) =>
	signSubgraphToken({
		name: NAME,
		key,
		body: BODY,
		headers,
		coverHeaders: cover,
	});

const SENT = { authorization: 'Bearer a', 'x-user-id': '1' };

describe('subgraphAuth: signedHeaders', () => {
	test('refuses a v1 token on a call carrying a listed header, naming it', async () => {
		const graxia = subgraph({ signedHeaders: ['authorization'] });
		const answer = await call(graxia, await v1(), SENT);
		expect(answer.status).toBe(401);
		expect(answer.errors?.[0]?.extensions?.code).toBe('SUBGRAPH_TOKEN_INVALID');
		expect(JSON.stringify(answer.errors)).toContain('authorization');
	});

	test('accepts a v1 token when the listed header is absent', async () => {
		const graxia = subgraph({ signedHeaders: ['authorization'] });
		expect((await call(graxia, await v1(), {})).data?.hello).toBe('world');
	});

	test('refuses a v2 token that does not cover a present listed header', async () => {
		const graxia = subgraph({ signedHeaders: ['authorization', 'x-user-id'] });
		const answer = await call(graxia, await v2(SENT, ['authorization']), SENT);
		expect(answer.errors?.[0]?.extensions?.code).toBe('SUBGRAPH_TOKEN_INVALID');
		expect(JSON.stringify(answer.errors)).toContain('x-user-id');
	});

	test('accepts a v2 token that covers them', async () => {
		const graxia = subgraph({ signedHeaders: ['Authorization', 'x-user-id'] });
		const answer = await call(
			graxia,
			await v2(SENT, ['authorization', 'x-user-id']),
			SENT,
		);
		expect(answer.data?.hello).toBe('world');
	});

	test('the replay probe: a captured call replayed with a forged x-user-id is refused', async () => {
		const graxia = subgraph({ signedHeaders: ['x-user-id'] });
		const token = await v2(SENT, ['authorization', 'x-user-id']);
		expect((await call(graxia, token, SENT)).data?.hello).toBe('world');
		const forged = await call(graxia, token, { ...SENT, 'x-user-id': '999' });
		expect(forged.status).toBe(401);
		expect(forged.errors?.[0]?.extensions?.code).toBe('SUBGRAPH_TOKEN_INVALID');
		// without signedHeaders, a v1 token replays with the forged identity
		const open = subgraph();
		expect(
			(await call(open, await v1(), { ...SENT, 'x-user-id': '999' })).data
				?.hello,
		).toBe('world');
	});
});

describe('subgraphAuth: minTokenVersion', () => {
	test('2 refuses a v1 token, accepts a v2 one', async () => {
		const graxia = subgraph({ minTokenVersion: 2 });
		const refused = await call(graxia, await v1(), {});
		expect(refused.status).toBe(401);
		expect(refused.errors?.[0]?.extensions?.code).toBe(
			'SUBGRAPH_TOKEN_INVALID',
		);
		expect((await call(graxia, await v2({}, []), {})).data?.hello).toBe(
			'world',
		);
	});

	test('1 (the default) accepts both', async () => {
		const graxia = subgraph();
		expect((await call(graxia, await v1(), {})).data?.hello).toBe('world');
		expect((await call(graxia, await v2({}, []), {})).data?.hello).toBe(
			'world',
		);
	});
});

describe('subgraphAuth: option errors', () => {
	test.each([
		['a signedHeaders that is not a list', { signedHeaders: 'authorization' }],
		['a bad header name', { signedHeaders: ['bad name'] }],
		[
			'33 headers',
			{ signedHeaders: Array.from({ length: 33 }, (_, i) => `x-${i}`) },
		],
		['a minTokenVersion of 3', { minTokenVersion: 3 }],
	])('%s throws a GraxiaConfigError', (_label, options) => {
		expect(() =>
			subgraphAuth({ name: NAME, keys: [key], ...options } as never),
		).toThrow(GraxiaConfigError);
	});
});
