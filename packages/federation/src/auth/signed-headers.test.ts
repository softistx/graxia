import { afterEach, describe, expect, test } from 'bun:test';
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

const servers: { stop(force?: boolean): unknown }[] = [];
afterEach(() => {
	for (const server of servers.splice(0)) server.stop(true);
});

type BunSocket = new (
	url: string,
	options: { protocols: string[]; headers: Record<string, string> },
) => WebSocket;

/** Opens a socket whose upgrade carries `upgrade`, sends the token; resolves 'ack' or the close code. */
async function connect(
	options: Partial<SubgraphAuthOptions>,
	upgrade: Record<string, string>,
	token: string,
): Promise<'ack' | number> {
	const server = subgraph(options).serve({ port: 0 });
	servers.push(server);
	const socket = new (WebSocket as unknown as BunSocket)(
		`ws://localhost:${server.port}/graphql`,
		{ protocols: ['graphql-transport-ws'], headers: upgrade },
	);
	return new Promise((resolve) => {
		socket.onclose = (event) => resolve(event.code);
		socket.onopen = () =>
			socket.send(
				JSON.stringify({
					type: 'connection_init',
					payload: { graxiaSubgraphToken: token },
				}),
			);
		socket.onmessage = (event) => {
			if (JSON.parse(String(event.data)).type === 'connection_ack') {
				resolve('ack');
				socket.close();
			}
		};
	});
}

const wsToken = (upgrade: Record<string, string>, cover?: readonly string[]) =>
	cover
		? signSubgraphToken({
				name: NAME,
				key,
				ws: true,
				headers: upgrade,
				coverHeaders: cover,
			})
		: signSubgraphToken({ name: NAME, key, ws: true });

describe('subgraphAuth: a socket and its upgrade headers', () => {
	const UPGRADE = { 'x-user-id': '1' };

	test('a v2 socket token that covers the upgrade headers is accepted', async () => {
		expect(
			await connect(
				{ signedHeaders: ['x-user-id'], minTokenVersion: 2 },
				UPGRADE,
				await wsToken(UPGRADE, ['x-user-id']),
			),
		).toBe('ack');
	});

	test('a forged x-user-id on the upgrade closes with 4401', async () => {
		expect(
			await connect(
				{ signedHeaders: ['x-user-id'] },
				{ 'x-user-id': '999' },
				await wsToken(UPGRADE, ['x-user-id']),
			),
		).toBe(4401);
	});

	test('a stripped covered header on the upgrade closes with 4401', async () => {
		expect(await connect({}, {}, await wsToken(UPGRADE, ['x-user-id']))).toBe(
			4401,
		);
	});

	test('a listed header the socket token does not cover closes with 4401', async () => {
		expect(
			await connect(
				{ signedHeaders: ['x-user-id'] },
				UPGRADE,
				await wsToken(UPGRADE, []),
			),
		).toBe(4401);
	});

	test('a v1 socket token under minTokenVersion 2 closes with 4401', async () => {
		expect(await connect({ minTokenVersion: 2 }, {}, await wsToken({}))).toBe(
			4401,
		);
	});
});
