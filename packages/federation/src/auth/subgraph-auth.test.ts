import { afterEach, describe, expect, test } from 'bun:test';
import {
	createGraxia,
	createMemoryCache,
	definePlugin,
	GraxiaConfigError,
	type KeyValueCache,
} from '@softistx/graxia';
import { createSubgraphSchema } from '../create-subgraph-schema';
import {
	type OperationParams,
	SUBGRAPH_TOKEN_HEADER,
	type SubgraphKey,
	signSubgraphToken,
} from '../token';
import type { SubgraphAuthOptions } from './options';
import { escapeReason } from './refusal';
import { subgraphAuth } from './subgraph-auth';

const key: SubgraphKey = {
	kid: '2026-11',
	secret: 'graxia-test-secret-0123456789abcdef',
};
const older: SubgraphKey = {
	kid: '2026-10',
	secret: 'graxia-older-secret-0123456789abcdef',
};
const NAME = 'products';
const URL = 'http://subgraph.test/graphql';

const schema = createSubgraphSchema()({
	typeDefs: `
		extend schema @link(url: "https://specs.apollo.dev/federation/v2.9", import: ["@key"])
		type Query { hello: String }
		type Product @key(fields: "id") { id: ID! name: String }
	`,
	resolvers: {
		Query: { hello: () => 'world' },
		Product: {
			__resolveReference: (reference: { id: string }) => ({
				id: reference.id,
				name: `Product ${reference.id}`,
			}),
		},
	},
});

const subgraph = (
	options: Partial<SubgraphAuthOptions> = {},
	introspection = false,
) =>
	createGraxia({
		schema,
		introspection,
		onUnexpected: false,
		plugins: [subgraphAuth({ name: NAME, keys: { current: key }, ...options })],
	});

interface Answer {
	status: number;
	headers: Headers;
	data?: Record<string, unknown> | null;
	errors?: { message: string; extensions?: Record<string, unknown> }[];
}

const answerOf = async (response: Response): Promise<Answer> => ({
	status: response.status,
	headers: response.headers,
	...((await response.json()) as object),
});

const post = (
	graxia: ReturnType<typeof subgraph>,
	body: string,
	headers: Record<string, string> = {},
) =>
	graxia
		.fetch(
			new Request(URL, {
				method: 'POST',
				headers: { 'content-type': 'application/json', ...headers },
				body,
			}),
		)
		.then(answerOf);

const bodyOf = (query: string, variables?: Record<string, unknown>) =>
	JSON.stringify({ query, variables });

/** Posts a query signed as the router signs it. */
const signed = async (
	graxia: ReturnType<typeof subgraph>,
	query: string,
	sign: Partial<Parameters<typeof signSubgraphToken>[0]> = {},
	variables?: Record<string, unknown>,
) => {
	const body = bodyOf(query, variables);
	const token = await signSubgraphToken({
		name: NAME,
		key,
		body,
		...sign,
	} as Parameters<typeof signSubgraphToken>[0]);
	return post(graxia, body, { [SUBGRAPH_TOKEN_HEADER]: token });
};

const codeOf = (answer: Answer) => answer.errors?.[0]?.extensions?.['code'];

const ENTITIES =
	'query ($r: [_Any!]!) { _entities(representations: $r) { ... on Product { name } } }';
const REPRESENTATIONS = { r: [{ __typename: 'Product', id: '1' }] };

/** Opens a socket, sends connection_init with the payload, then the queries; resolves with its messages and its close code. */
const socketRunClosed = (
	servers: { stop(force?: boolean): unknown }[],
	graxia: ReturnType<typeof subgraph>,
	payload: Record<string, unknown> | undefined,
	queries: (string | Record<string, unknown>)[],
) => {
	const server = graxia.serve({ port: 0 });
	servers.push(server);
	const socket = new WebSocket(
		`ws://localhost:${server.port}/graphql`,
		'graphql-transport-ws',
	);
	const messages: Record<string, unknown>[] = [];
	return new Promise<{
		messages: Record<string, unknown>[];
		code: number;
	}>((resolve, reject) => {
		let ended = 0;
		socket.onopen = () =>
			socket.send(JSON.stringify({ type: 'connection_init', payload }));
		socket.onerror = () => reject(new Error('socket error'));
		socket.onclose = (event) => {
			resolve({ messages, code: event.code });
		};
		socket.onmessage = (event) => {
			const message = JSON.parse(String(event.data)) as Record<string, unknown>;
			messages.push(message);
			if (message['type'] === 'connection_ack') {
				queries.forEach((query, index) => {
					socket.send(
						JSON.stringify({
							id: String(index),
							type: 'subscribe',
							payload: typeof query === 'string' ? { query } : query,
						}),
					);
				});
			}
			if (message['type'] === 'complete' || message['type'] === 'error') {
				ended += 1;
				if (ended === queries.length) socket.close();
			}
		};
	});
};

const socketRun = async (
	...args: Parameters<typeof socketRunClosed>
): Promise<Record<string, unknown>[]> =>
	(await socketRunClosed(...args)).messages;

const socketErrorCode = (message: Record<string, unknown> | undefined) =>
	(
		message?.['payload'] as { extensions?: { code?: string } }[] | undefined
	)?.[0]?.extensions?.code;

describe("subgraphAuth, protect: 'all'", () => {
	test('an unsigned request is refused with a 401 and a fix', async () => {
		const answer = await post(subgraph(), bodyOf('{ hello }'));
		expect(answer.status).toBe(401);
		expect(answer.data).toBeUndefined();
		expect(codeOf(answer)).toBe('SUBGRAPH_TOKEN_REQUIRED');
		expect(answer.errors?.[0]?.extensions?.['fix']).toContain(
			'x-graxia-subgraph-token',
		);
		expect(answer.headers.get('cache-control')).toBe('no-store');
	});

	test('an unsigned _entities is refused', async () => {
		const answer = await post(subgraph(), bodyOf(ENTITIES, REPRESENTATIONS));
		expect(answer.status).toBe(401);
		expect(codeOf(answer)).toBe('SUBGRAPH_TOKEN_REQUIRED');
	});

	test('an unsigned GET is refused', async () => {
		const graxia = subgraph();
		const get = await graxia.fetch(
			new Request(`${URL}?query=${encodeURIComponent('{ hello }')}`, {
				headers: { 'x-graphql-csrf': '1' },
			}),
		);
		expect(get.status).toBe(401);
	});

	test('the refusal follows the Accept header', async () => {
		const answer = await post(subgraph(), bodyOf('{ hello }'), {
			accept: 'application/graphql-response+json',
		});
		expect(answer.headers.get('content-type')).toContain(
			'application/graphql-response+json',
		);
	});

	test('a signed request is answered', async () => {
		const graxia = subgraph();
		expect((await signed(graxia, '{ hello }')).data).toEqual({
			hello: 'world',
		});
		const entities = await signed(graxia, ENTITIES, {}, REPRESENTATIONS);
		expect(entities.status).toBe(200);
		expect(entities.data).toEqual({ _entities: [{ name: 'Product 1' }] });
	});

	test('a signed _service answers with introspection off, and __schema does not', async () => {
		const graxia = subgraph({}, false);
		const service = await signed(graxia, '{ _service { sdl } }');
		expect(service.status).toBe(200);
		expect(
			(service.data as { _service: { sdl: string } })._service.sdl,
		).toContain('type Product');
		const introspected = await signed(
			graxia,
			'{ __schema { types { name } } }',
		);
		expect(introspected.data).toBeUndefined();
		expect(introspected.errors?.[0]?.message).toContain(
			'introspection is not allowed',
		);
	});

	test('a tampered body is refused', async () => {
		const token = await signSubgraphToken({
			name: NAME,
			key,
			body: bodyOf('{ hello }'),
		});
		const answer = await post(subgraph(), bodyOf('{ hello  }'), {
			[SUBGRAPH_TOKEN_HEADER]: token,
		});
		expect(answer.status).toBe(401);
		expect(codeOf(answer)).toBe('SUBGRAPH_TOKEN_INVALID');
	});

	test('a token for another subgraph, or made with an unknown key, is refused', async () => {
		const graxia = subgraph();
		expect(codeOf(await signed(graxia, '{ hello }', { name: 'reviews' }))).toBe(
			'SUBGRAPH_TOKEN_INVALID',
		);
		expect(codeOf(await signed(graxia, '{ hello }', { key: older }))).toBe(
			'SUBGRAPH_TOKEN_INVALID',
		);
	});

	test('an expired token is refused as expired, within the skew it is not', async () => {
		const start = Date.now();
		const late = subgraph({ now: () => start + 36_000 });
		const answer = await signed(late, '{ hello }', { now: () => start });
		expect(answer.status).toBe(401);
		expect(codeOf(answer)).toBe('SUBGRAPH_TOKEN_EXPIRED');
		const within = subgraph({ now: () => start + 34_000 });
		expect(
			(await signed(within, '{ hello }', { now: () => start })).status,
		).toBe(200);
		const strict = subgraph({ now: () => start + 32_000, skewSeconds: 0 });
		expect(
			codeOf(await signed(strict, '{ hello }', { now: () => start })),
		).toBe('SUBGRAPH_TOKEN_EXPIRED');
	});

	test('rotation: both keys of the set are accepted, by key id', async () => {
		const graxia = subgraph({ keys: { current: key, previous: older } });
		expect((await signed(graxia, '{ hello }')).status).toBe(200);
		expect((await signed(graxia, '{ hello }', { key: older })).status).toBe(
			200,
		);
		const list = subgraph({ keys: [key, older] });
		expect((await signed(list, '{ hello }', { key: older })).status).toBe(200);
	});

	test('a signed GET is refused: the token covers a body', async () => {
		const token = await signSubgraphToken({ name: NAME, key, body: '' });
		const response = await subgraph().fetch(
			new Request(`${URL}?query=${encodeURIComponent('{ hello }')}`, {
				headers: { 'x-graphql-csrf': '1', [SUBGRAPH_TOKEN_HEADER]: token },
			}),
		);
		const answer = await answerOf(response);
		expect(answer.status).toBe(401);
		expect(codeOf(answer)).toBe('SUBGRAPH_TOKEN_INVALID');
		expect(answer.errors?.[0]?.extensions?.['fix']).toContain('POST');
	});

	test('a signed body over maxBodyBytes is refused before it is hashed', async () => {
		const graxia = subgraph({ maxBodyBytes: 64 });
		const answer = await signed(graxia, `{ hello ${'#'.repeat(80)}\n }`);
		expect(answer.status).toBe(401);
		expect(codeOf(answer)).toBe('SUBGRAPH_TOKEN_INVALID');
		expect(answer.errors?.[0]?.extensions?.['fix']).toContain('maxBodyBytes');
		expect((await signed(graxia, '{ hello }')).status).toBe(200);
	});

	test('a forged Upgrade header on a POST is refused in onRequest, before the body is read', async () => {
		// A body that is not JSON: only a refusal made before parsing answers 401.
		const answer = await post(subgraph(), '{ not json', {
			upgrade: 'websocket',
		});
		expect(answer.data).toBeUndefined();
		expect(codeOf(answer)).toBe('SUBGRAPH_TOKEN_REQUIRED');
		expect(answer.status).toBe(401);
	});

	test('a 401 carries the GraxiaSubgraph challenge, from onRequest and from validation', async () => {
		const early = await post(subgraph(), bodyOf('{ hello }'));
		expect(early.headers.get('www-authenticate')).toBe('GraxiaSubgraph');
		const late = await post(
			subgraph({ protect: 'federation' }),
			bodyOf('{ _service { sdl } }'),
		);
		expect(late.status).toBe(401);
		expect(late.headers.get('www-authenticate')).toBe('GraxiaSubgraph');
	});

	test('a token that cannot be right is refused without reading the body', async () => {
		const graxia = subgraph();
		const body = bodyOf('{ hello }');
		const unknownKid = await signSubgraphToken({
			name: NAME,
			key: older,
			body,
		});
		for (const token of ['garbage', 'v1.a.b', unknownKid]) {
			const request = new Request(URL, {
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					[SUBGRAPH_TOKEN_HEADER]: token,
				},
				body,
			});
			let clones = 0;
			const clone = request.clone.bind(request);
			request.clone = () => {
				clones += 1;
				return clone();
			};
			const answer = await answerOf(await graxia.fetch(request));
			expect(answer.status).toBe(401);
			expect(codeOf(answer)).toBe('SUBGRAPH_TOKEN_INVALID');
			expect(clones).toBe(0);
			expect(request.bodyUsed).toBe(false);
		}
	});

	test('a token that lives past maxTtlSeconds is refused as invalid', async () => {
		const long = await signed(subgraph(), '{ hello }', { ttlSeconds: 3600 });
		expect(long.status).toBe(401);
		expect(codeOf(long)).toBe('SUBGRAPH_TOKEN_INVALID');
		const graxia = subgraph({ maxTtlSeconds: 10, skewSeconds: 0 });
		expect((await signed(graxia, '{ hello }', { ttlSeconds: 10 })).status).toBe(
			200,
		);
		expect((await signed(graxia, '{ hello }', { ttlSeconds: 12 })).status).toBe(
			401,
		);
	});

	test('a signed batch is answered: the token covers the whole body', async () => {
		const graxia = createGraxia({
			schema,
			batching: true,
			onUnexpected: false,
			plugins: [subgraphAuth({ name: NAME, keys: [key] })],
		});
		const body = JSON.stringify([
			{ query: '{ hello }' },
			{ query: '{ _service { sdl } }' },
		]);
		const token = await signSubgraphToken({ name: NAME, key, body });
		const response = await graxia.fetch(
			new Request(URL, {
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					[SUBGRAPH_TOKEN_HEADER]: token,
				},
				body,
			}),
		);
		expect(response.status).toBe(200);
		const results = (await response.json()) as {
			data?: Record<string, unknown>;
		}[];
		expect(results).toHaveLength(2);
		expect(results[0]?.data).toEqual({ hello: 'world' });
		expect(results[1]?.data?.['_service']).toBeDefined();
		const unsigned = await graxia.fetch(
			new Request(URL, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body,
			}),
		);
		expect(unsigned.status).toBe(401);
	});

	test('graxia.execute is answered when its body is signed', async () => {
		const graxia = subgraph();
		const document = 'query Hello { hello }';
		const body = JSON.stringify({ query: document, operationName: 'Hello' });
		const token = await signSubgraphToken({ name: NAME, key, body });
		const result = await graxia.execute({
			document,
			operationName: 'Hello',
			headers: { [SUBGRAPH_TOKEN_HEADER]: token },
		});
		expect(result.data).toEqual({ hello: 'world' });
	});

	test('graxia.execute is an unsigned request too', async () => {
		const refused = subgraph()
			.execute({ document: '{ hello }' })
			.catch((error: { response?: Response }) => error.response?.status);
		expect(await refused).toBe(401);
		const open = subgraph({ protect: 'federation' });
		expect((await open.execute({ document: '{ hello }' })).data).toEqual({
			hello: 'world',
		});
	});
});

describe("subgraphAuth, protect: 'federation'", () => {
	const open = () => subgraph({ protect: 'federation' });

	test('an unsigned public query is answered', async () => {
		const answer = await post(open(), bodyOf('{ hello }'));
		expect(answer.status).toBe(200);
		expect(answer.data).toEqual({ hello: 'world' });
	});

	test('an unsigned _entities is refused', async () => {
		const answer = await post(open(), bodyOf(ENTITIES, REPRESENTATIONS));
		expect(answer.status).toBe(401);
		expect(answer.data).toBeUndefined();
		expect(codeOf(answer)).toBe('SUBGRAPH_TOKEN_REQUIRED');
	});

	test.each([
		['plain', '{ _service { sdl } }'],
		['aliased, beside a public field', '{ hello s: _service { sdl } }'],
		['in an inline fragment', '{ ... on Query { ... { _service { sdl } } } }'],
		[
			'in a nested fragment',
			'query { ...A } fragment A on Query { ...B } fragment B on Query { _service { sdl } }',
		],
		[
			'in the operation that is not picked',
			'query Public { hello } query Hidden { _service { sdl } }',
		],
		['skipped', '{ hello _service @skip(if: true) { sdl } }'],
	])('an unsigned _service is refused: %s', async (_label, query) => {
		const answer = await post(
			open(),
			JSON.stringify({
				query,
				...(query.includes('Public') ? { operationName: 'Public' } : {}),
			}),
		);
		expect(answer.status).toBe(401);
		expect(answer.data).toBeUndefined();
		expect(codeOf(answer)).toBe('SUBGRAPH_TOKEN_REQUIRED');
	});

	test('a signed _entities and _service are answered', async () => {
		const graxia = open();
		expect((await signed(graxia, ENTITIES, {}, REPRESENTATIONS)).data).toEqual({
			_entities: [{ name: 'Product 1' }],
		});
		expect((await signed(graxia, '{ _service { sdl } }')).status).toBe(200);
	});

	test('a token that is sent and wrong is refused, public query or not', async () => {
		const answer = await post(open(), bodyOf('{ hello }'), {
			[SUBGRAPH_TOKEN_HEADER]: 'v1.nope',
		});
		expect(answer.status).toBe(401);
		expect(codeOf(answer)).toBe('SUBGRAPH_TOKEN_INVALID');
	});

	test('a public query is refused once, then served from the validation cache as before', async () => {
		const graxia = open();
		for (let i = 0; i < 2; i += 1) {
			expect((await post(graxia, bodyOf('{ hello }'))).status).toBe(200);
			expect((await post(graxia, bodyOf('{ _service { sdl } }'))).status).toBe(
				401,
			);
			expect((await signed(graxia, '{ _service { sdl } }')).status).toBe(200);
		}
	});
});

describe('subgraphAuth: a later plugin cannot replace the refusal', () => {
	const SDL = '{ _service { sdl } }';
	/** What a validation cache does: it answers "valid" for every document. */
	const accepting = definePlugin({
		name: 'accept-all',
		onValidate: ({ setResult }) => setResult([]),
	});
	const withCache = (options: Partial<SubgraphAuthOptions> = {}) =>
		createGraxia({
			schema,
			onUnexpected: false,
			plugins: [
				subgraphAuth({ name: NAME, keys: [key], ...options }),
				accepting,
			],
		}) as ReturnType<typeof subgraph>;

	test("HTTP, 'federation': signed then unsigned", async () => {
		const graxia = withCache({ protect: 'federation' });
		expect((await signed(graxia, SDL)).status).toBe(200);
		const unsigned = await post(graxia, bodyOf(SDL));
		expect(unsigned.status).toBe(401);
		expect(unsigned.data).toBeUndefined();
		expect(codeOf(unsigned)).toBe('SUBGRAPH_TOKEN_REQUIRED');
	});

	test("HTTP, 'federation': unsigned then signed", async () => {
		const graxia = withCache({ protect: 'federation' });
		const unsigned = await post(graxia, bodyOf(SDL));
		expect(unsigned.status).toBe(401);
		expect(codeOf(unsigned)).toBe('SUBGRAPH_TOKEN_REQUIRED');
		const answer = await signed(graxia, SDL);
		expect(answer.status).toBe(200);
		expect(answer.data?.['_service']).toBeDefined();
		expect((await post(graxia, bodyOf(SDL))).status).toBe(401);
	});

	const servers: { stop(force?: boolean): unknown }[] = [];
	afterEach(() => {
		for (const server of servers.splice(0)) server.stop(true);
	});
	const overSocket = (
		graxia: ReturnType<typeof subgraph>,
		payload: Record<string, unknown>,
	) => socketRun(servers, graxia, payload, [SDL]);

	test.each([
		['signed then unsigned', [true, false]],
		['unsigned then signed', [false, true]],
	] as const)(
		'a socket, signed or refused at connection_init: %s',
		async (_label, order) => {
			const graxia = withCache();
			for (const isSigned of order) {
				const payload = isSigned
					? {
							graxiaSubgraphToken: await signSubgraphToken({
								name: NAME,
								key,
								ws: true,
							}),
						}
					: {};
				const [message] = (await overSocket(graxia, payload)).filter(
					(entry) => entry['id'] === '0',
				);
				if (isSigned) {
					expect(message?.['type']).toBe('next');
				} else {
					// Refused at connection_init: closed before any acknowledgement.
					expect(message).toBeUndefined();
				}
			}
		},
	);
});

describe('subgraphAuth: nonces', () => {
	test('a token is accepted once', async () => {
		const graxia = subgraph({ nonces: createMemoryCache() });
		const body = bodyOf('{ hello }');
		const token = await signSubgraphToken({
			name: NAME,
			key,
			body,
			nonce: true,
		});
		const headers = { [SUBGRAPH_TOKEN_HEADER]: token };
		expect((await post(graxia, body, headers)).status).toBe(200);
		const replay = await post(graxia, body, headers);
		expect(replay.status).toBe(401);
		expect(codeOf(replay)).toBe('SUBGRAPH_TOKEN_INVALID');
		expect(replay.errors?.[0]?.extensions?.['fix']).toContain('already used');
	});

	test('a token without a nonce is refused', async () => {
		const graxia = subgraph({ nonces: createMemoryCache() });
		const answer = await signed(graxia, '{ hello }');
		expect(answer.status).toBe(401);
		expect(codeOf(answer)).toBe('SUBGRAPH_TOKEN_INVALID');
		expect(answer.errors?.[0]?.extensions?.['fix']).toContain('nonce: true');
	});

	test('without a cache, a token replays until it expires', async () => {
		const graxia = subgraph();
		const body = bodyOf('{ hello }');
		const token = await signSubgraphToken({ name: NAME, key, body });
		const headers = { [SUBGRAPH_TOKEN_HEADER]: token };
		expect((await post(graxia, body, headers)).status).toBe(200);
		expect((await post(graxia, body, headers)).status).toBe(200);
	});

	test('a nonce stripped from the token is refused', async () => {
		const graxia = subgraph({ nonces: createMemoryCache() });
		const body = bodyOf('{ hello }');
		const [v, kid, exp, , sig] = (
			await signSubgraphToken({ name: NAME, key, body, nonce: true })
		).split('.');
		const answer = await post(graxia, body, {
			[SUBGRAPH_TOKEN_HEADER]: [v, kid, exp, sig].join('.'),
		});
		expect(answer.status).toBe(401);
		expect(codeOf(answer)).toBe('SUBGRAPH_TOKEN_INVALID');
	});

	test('two simultaneous copies of one token: one passes, one is refused', async () => {
		const graxia = subgraph({ nonces: createMemoryCache() });
		const body = bodyOf('{ hello }');
		const token = await signSubgraphToken({
			name: NAME,
			key,
			body,
			nonce: true,
		});
		const headers = { [SUBGRAPH_TOKEN_HEADER]: token };
		const answers = await Promise.all([
			post(graxia, body, headers),
			post(graxia, body, headers),
		]);
		expect(answers.map((answer) => answer.status).sort()).toEqual([200, 401]);
		const refused = answers.find((answer) => answer.status === 401);
		expect(codeOf(refused as never)).toBe('SUBGRAPH_TOKEN_INVALID');
		expect(refused?.errors?.[0]?.extensions?.['fix']).toContain('already used');
	});

	test('a cache without add falls back to read then write', async () => {
		const inner = createMemoryCache();
		const { add: _add, ...withoutAdd } = inner;
		const graxia = subgraph({ nonces: withoutAdd });
		const body = bodyOf('{ hello }');
		const token = await signSubgraphToken({
			name: NAME,
			key,
			body,
			nonce: true,
		});
		const headers = { [SUBGRAPH_TOKEN_HEADER]: token };
		expect((await post(graxia, body, headers)).status).toBe(200);
		const replay = await post(graxia, body, headers);
		expect(replay.status).toBe(401);
		expect(codeOf(replay)).toBe('SUBGRAPH_TOKEN_INVALID');
	});

	test('a cache that fails does not let the call through', async () => {
		const failing: KeyValueCache = {
			...createMemoryCache(),
			get: () => Promise.reject(new Error('cache down')),
			add: () => Promise.reject(new Error('cache down')),
		};
		const graxia = subgraph({ nonces: failing });
		const answer = await signed(graxia, '{ hello }', { nonce: true });
		expect(answer.status).toBeGreaterThanOrEqual(500);
		expect(answer.data).toBeUndefined();
	});

	test('a refused token does not spend its nonce', async () => {
		const graxia = subgraph({ nonces: createMemoryCache() });
		const body = bodyOf('{ hello }');
		const token = await signSubgraphToken({
			name: NAME,
			key,
			body,
			nonce: 'n-1',
		});
		const headers = { [SUBGRAPH_TOKEN_HEADER]: token };
		expect((await post(graxia, `${body} `, headers)).status).toBe(401);
		expect((await post(graxia, body, headers)).status).toBe(200);
	});
});

describe('subgraphAuth over a WebSocket', () => {
	const servers: { stop(force?: boolean): unknown }[] = [];
	afterEach(() => {
		for (const server of servers.splice(0)) server.stop(true);
	});

	const run = (
		graxia: ReturnType<typeof subgraph>,
		payload: Record<string, unknown> | undefined,
		queries: string[],
	) => socketRun(servers, graxia, payload, queries);
	const errorCode = socketErrorCode;
	const byId = (messages: Record<string, unknown>[], id: string) =>
		messages.filter((message) => message['id'] === id);

	test('a signed connection_init opens the socket for its operations', async () => {
		const token = await signSubgraphToken({ name: NAME, key, ws: true });
		const messages = await run(subgraph(), { graxiaSubgraphToken: token }, [
			'{ hello }',
			'{ _service { sdl } }',
		]);
		expect(byId(messages, '0')[0]).toEqual({
			id: '0',
			type: 'next',
			payload: { data: { hello: 'world' } },
		});
		expect(byId(messages, '1')[0]?.['type']).toBe('next');
	});

	/** The messages a socket got and the close code it ended with. */
	const closedWith = async (
		graxia: ReturnType<typeof subgraph>,
		payload: Record<string, unknown> | undefined,
	) => {
		return socketRunClosed(servers, graxia, payload, ['{ hello }']);
	};

	test('without a token the socket closes 4401 before the acknowledgement', async () => {
		for (const payload of [undefined, {}]) {
			const { messages, code } = await closedWith(subgraph(), payload);
			expect(code).toBe(4401);
			expect(messages).toEqual([]);
		}
	});

	test('a token signed for a body closes the socket 4401 before the acknowledgement', async () => {
		const token = await signSubgraphToken({ name: NAME, key, body: '' });
		const { messages, code } = await closedWith(subgraph(), {
			graxiaSubgraphToken: token,
		});
		expect(code).toBe(4401);
		expect(messages).toEqual([]);
	});

	test('an expired token closes the socket 4401 before the acknowledgement', async () => {
		const token = await signSubgraphToken({
			name: NAME,
			key,
			ws: true,
			now: () => Date.now() - 120_000,
		});
		const { messages, code } = await closedWith(subgraph(), {
			graxiaSubgraphToken: token,
		});
		expect(code).toBe(4401);
		expect(messages).toEqual([]);
	});

	test('a signed socket is acknowledged and closes normally', async () => {
		const token = await signSubgraphToken({ name: NAME, key, ws: true });
		const { messages, code } = await closedWith(subgraph(), {
			graxiaSubgraphToken: token,
		});
		expect(messages[0]).toMatchObject({ type: 'connection_ack' });
		expect(code).not.toBe(4401);
	});

	test("protect: 'federation': a wrong token still closes 4401, an absent one opens", async () => {
		const wrong = await closedWith(subgraph({ protect: 'federation' }), {
			graxiaSubgraphToken: 'nonsense',
		});
		expect(wrong.code).toBe(4401);
		expect(wrong.messages).toEqual([]);
		const none = await closedWith(subgraph({ protect: 'federation' }), {});
		expect(none.messages[0]).toMatchObject({ type: 'connection_ack' });
	});

	test("protect: 'federation': an unsigned socket reads public fields only", async () => {
		const messages = await run(subgraph({ protect: 'federation' }), {}, [
			'{ hello }',
			'{ _service { sdl } }',
		]);
		expect(byId(messages, '0')[0]?.['type']).toBe('next');
		expect(byId(messages, '1')[0]?.['type']).toBe('error');
		expect(errorCode(byId(messages, '1')[0])).toBe('SUBGRAPH_TOKEN_REQUIRED');
	});

	test('with nonces, one token opens one socket', async () => {
		const graxia = subgraph({ nonces: createMemoryCache() });
		const token = await signSubgraphToken({
			name: NAME,
			key,
			ws: true,
			nonce: true,
		});
		const first = await run(graxia, { graxiaSubgraphToken: token }, [
			'{ hello }',
			'{ hello }',
		]);
		expect(byId(first, '0')[0]?.['type']).toBe('next');
		expect(byId(first, '1')[0]?.['type']).toBe('next');
		const second = await closedWith(graxia, { graxiaSubgraphToken: token });
		expect(second.messages).toEqual([]);
		expect(second.code).toBe(4401);
	});

	test('onRefused hears a socket refused at connection_init once, with the reason escaped', async () => {
		const seen: { code: string; reason: string; request: Request }[] = [];
		const graxia = subgraph({ onRefused: (call) => void seen.push(call) });
		const { messages } = await closedWith(graxia, {
			graxiaSubgraphToken: 'nonsense\n',
		});
		expect(seen).toHaveLength(1);
		expect(seen[0]?.code).toBe('SUBGRAPH_TOKEN_INVALID');
		expect(
			[...(seen[0]?.reason ?? '')].every((char) => char >= ' ' && char <= '~'),
		).toBe(true);
		expect(JSON.stringify(messages)).not.toContain(seen[0]?.reason ?? '?');
		const signedToken = await signSubgraphToken({ name: NAME, key, ws: true });
		await closedWith(graxia, { graxiaSubgraphToken: signedToken });
		expect(seen).toHaveLength(1);
	});

	test('onRefused hears a socket with no payload once', async () => {
		const seen: { code: string }[] = [];
		const graxia = subgraph({
			protect: 'all',
			onRefused: (call) => void seen.push(call),
		});
		await closedWith(graxia, undefined);
		expect(seen.map((call) => call.code)).toEqual(['SUBGRAPH_TOKEN_REQUIRED']);
	});

	test('a nonce spent at connection_init is not a replay at the first operation', async () => {
		const seen: { code: string }[] = [];
		const graxia = subgraph({
			nonces: createMemoryCache(),
			onRefused: (call) => void seen.push(call),
		});
		const token = await signSubgraphToken({
			name: NAME,
			key,
			ws: true,
			nonce: true,
		});
		const messages = await run(graxia, { graxiaSubgraphToken: token }, [
			'{ hello }',
			'{ hello }',
		]);
		expect(byId(messages, '0')[0]?.['type']).toBe('next');
		expect(byId(messages, '1')[0]?.['type']).toBe('next');
		expect(seen).toEqual([]);
	});
});

describe('subgraphAuth: a socket token bound to its operation', () => {
	const servers: { stop(force?: boolean): unknown }[] = [];
	afterEach(() => {
		for (const server of servers.splice(0)) server.stop(true);
	});

	const A = '{ hello }';
	const B = '{ _service { sdl } }';
	const bound = (
		query: string,
		over: { nonce?: boolean; operation?: OperationParams } = {},
	) =>
		signSubgraphToken({
			name: NAME,
			key,
			ws: true,
			operation: over.operation ?? { query },
			coverHeaders: [],
			...(over.nonce ? { nonce: true } : {}),
		});
	const run = (
		graxia: ReturnType<typeof subgraph>,
		token: string,
		queries: (string | Record<string, unknown>)[],
	) =>
		socketRunClosed(servers, graxia, { graxiaSubgraphToken: token }, queries);
	const kinds = (messages: Record<string, unknown>[], id: string) =>
		messages.find((m) => m['id'] === id && m['type'] !== 'complete');

	test('opens the one operation it was signed for', async () => {
		const { messages } = await run(subgraph(), await bound(A), [A]);
		expect(kinds(messages, '0')?.['type']).toBe('next');
	});

	test('refuses another operation, with the reason in onRefused', async () => {
		const seen: { code: string; reason: string }[] = [];
		const graxia = subgraph({ onRefused: (call) => void seen.push(call) });
		const { messages } = await run(graxia, await bound(A), [B]);
		const reply = kinds(messages, '0');
		expect(reply?.['type']).toBe('error');
		expect(socketErrorCode(reply)).toBe('SUBGRAPH_TOKEN_INVALID');
		expect(seen.map((call) => call.reason)).toEqual([
			'the operation differs from the one the token was signed for',
		]);
	});

	test('refuses a second operation on the socket, even the same one', async () => {
		const { messages } = await run(subgraph(), await bound(A), [A, A]);
		expect(kinds(messages, '0')?.['type']).toBe('next');
		const second = kinds(messages, '1');
		expect(second?.['type']).toBe('error');
		expect(socketErrorCode(second)).toBe('SUBGRAPH_TOKEN_INVALID');
	});

	test('a captured token does not open another operation on a new socket', async () => {
		const graxia = subgraph();
		const token = await bound(A);
		await run(graxia, token, [A]);
		const { messages } = await run(graxia, token, [B]);
		expect(kinds(messages, '0')?.['type']).toBe('error');
		expect(socketErrorCode(kinds(messages, '0'))).toBe(
			'SUBGRAPH_TOKEN_INVALID',
		);
	});

	test('with nonces, a captured token does not open a second socket', async () => {
		const graxia = subgraph({ nonces: createMemoryCache() });
		const token = await bound(A, { nonce: true });
		expect(kinds((await run(graxia, token, [A])).messages, '0')?.['type']).toBe(
			'next',
		);
		const second = await run(graxia, token, [A]);
		expect(second.code).toBe(4401);
		expect(second.messages).toEqual([]);
	});

	test('matches the operation the router signed, with a name and variables in another key order', async () => {
		const query = 'query Q($x: Boolean!) { hello @include(if: $x) }';
		const token = await bound(query, {
			operation: {
				operationName: 'Q',
				query,
				variables: { a: { y: 1, x: [1, 2] }, x: true },
			},
		});
		const { messages } = await run(subgraph(), token, [
			{
				variables: { x: true, a: { x: [1, 2], y: 1 } },
				operationName: 'Q',
				query,
			},
		]);
		expect(kinds(messages, '0')?.['type']).toBe('next');
		const other = await run(subgraph(), token, [
			{
				operationName: 'Q',
				query,
				variables: { x: false, a: { x: [1, 2], y: 1 } },
			},
		]);
		expect(socketErrorCode(kinds(other.messages, '0'))).toBe(
			'SUBGRAPH_TOKEN_INVALID',
		);
	});

	test('a v3 token is not valid over HTTP', async () => {
		const token = await bound(A);
		const answer = await post(subgraph(), bodyOf(A), {
			[SUBGRAPH_TOKEN_HEADER]: token,
		});
		expect(answer.status).toBe(401);
		expect(codeOf(answer)).toBe('SUBGRAPH_TOKEN_INVALID');
	});

	test('requireBoundSockets refuses a v2 socket token at connection_init', async () => {
		const token = await signSubgraphToken({
			name: NAME,
			key,
			ws: true,
			coverHeaders: [],
		});
		const { messages, code } = await run(
			subgraph({ requireBoundSockets: true }),
			token,
			[A],
		);
		expect(code).toBe(4401);
		expect(messages).toEqual([]);
	});

	test('requireBoundSockets refuses a v1 socket token at connection_init', async () => {
		const token = await signSubgraphToken({ name: NAME, key, ws: true });
		const { messages, code } = await run(
			subgraph({ requireBoundSockets: true }),
			token,
			[A],
		);
		expect(code).toBe(4401);
		expect(messages).toEqual([]);
	});

	test('requireBoundSockets accepts a v3 socket token', async () => {
		const { messages } = await run(
			subgraph({ requireBoundSockets: true }),
			await bound(A),
			[A],
		);
		expect(kinds(messages, '0')?.['type']).toBe('next');
	});

	test('without requireBoundSockets a v2 socket token still opens many operations', async () => {
		const token = await signSubgraphToken({
			name: NAME,
			key,
			ws: true,
			coverHeaders: [],
		});
		const { messages } = await run(subgraph(), token, [A, B]);
		expect(kinds(messages, '0')?.['type']).toBe('next');
		expect(kinds(messages, '1')?.['type']).toBe('next');
	});
});

describe('subgraphAuth: onRefused', () => {
	type Seen = { code: string; reason: string; request: Request };

	test('is told of an unsigned request, a wrong token and a replayed one', async () => {
		const seen: Seen[] = [];
		const graxia = subgraph({
			nonces: createMemoryCache(),
			onRefused: (call) => {
				seen.push(call);
			},
		});
		const body = bodyOf('{ hello }');
		await post(graxia, body);
		await post(graxia, body, { [SUBGRAPH_TOKEN_HEADER]: 'nonsense' });
		const token = await signSubgraphToken({
			name: NAME,
			key,
			body,
			nonce: true,
		});
		const headers = { [SUBGRAPH_TOKEN_HEADER]: token };
		await post(graxia, body, headers);
		await post(graxia, body, headers);
		expect(seen.map((call) => call.code)).toEqual([
			'SUBGRAPH_TOKEN_REQUIRED',
			'SUBGRAPH_TOKEN_INVALID',
			'SUBGRAPH_TOKEN_INVALID',
		]);
		expect(seen.map((call) => call.reason)).toEqual([
			'the request has no subgraph token',
			'the token does not have 4 to 7 segments',
			'the nonce was already used',
		]);
		expect(seen[0]?.request.method).toBe('POST');
	});

	test('is told of an unsigned federation field under protect federation, not of a public one', async () => {
		const seen: Seen[] = [];
		const graxia = subgraph({
			protect: 'federation',
			onRefused: (call) => {
				seen.push(call);
			},
		});
		await post(graxia, bodyOf('{ hello }'));
		expect(seen).toHaveLength(0);
		await post(graxia, bodyOf('{ _service { sdl } }'));
		expect(seen.map((call) => call.code)).toEqual(['SUBGRAPH_TOKEN_REQUIRED']);
	});

	test('is not told of an accepted call', async () => {
		const seen: Seen[] = [];
		const graxia = subgraph({ onRefused: (call) => void seen.push(call) });
		expect((await signed(graxia, '{ hello }')).status).toBe(200);
		expect(seen).toHaveLength(0);
	});

	test('a callback that throws or rejects does not change the refusal', async () => {
		for (const onRefused of [
			() => {
				throw new Error('boom');
			},
			() => Promise.reject(new Error('boom')),
		]) {
			const graxia = subgraph({ onRefused });
			const body = bodyOf('{ hello }');
			const unsigned = await post(graxia, body);
			expect(unsigned.status).toBe(401);
			expect(codeOf(unsigned)).toBe('SUBGRAPH_TOKEN_REQUIRED');
			const wrong = await post(graxia, body, {
				[SUBGRAPH_TOKEN_HEADER]: 'nonsense',
			});
			expect(wrong.status).toBe(401);
			expect(codeOf(wrong)).toBe('SUBGRAPH_TOKEN_INVALID');
		}
	});

	test('the reason has control and non-ASCII characters escaped and is cut', () => {
		expect(escapeReason('a\nb\u00e9')).toBe('a\\u{a}b\\u{e9}');
		// A literal backslash is escaped too, so typed text cannot pass for an escape.
		expect(escapeReason('\\u{a}')).toBe('\\u{5c}u{a}');
		expect(escapeReason('x'.repeat(500))).toHaveLength(201);
	});

	test('the reason is never in the answer, over HTTP', async () => {
		const seen: Seen[] = [];
		const graxia = subgraph({ onRefused: (call) => void seen.push(call) });
		const answer = await post(graxia, bodyOf('{ hello }'), {
			[SUBGRAPH_TOKEN_HEADER]: 'nonsense',
		});
		expect(seen).toHaveLength(1);
		expect(JSON.stringify(answer)).not.toContain(seen[0]?.reason);
		expect(JSON.stringify(answer)).not.toContain('segments');
	});

	test('the HTTP path calls the callback exactly once', async () => {
		const seen: Seen[] = [];
		const graxia = subgraph({ onRefused: (call) => void seen.push(call) });
		await post(graxia, bodyOf('{ hello }'));
		expect(seen).toHaveLength(1);
	});

	describe('on the onValidate path', () => {
		const servers: { stop(force?: boolean): unknown }[] = [];
		afterEach(() => {
			for (const server of servers.splice(0)) server.stop(true);
		});

		test('a missing token under protect federation: once, with its code and reason, and not in the answer', async () => {
			const seen: Seen[] = [];
			const graxia = subgraph({
				protect: 'federation',
				onRefused: (call) => void seen.push(call),
			});
			const answer = await post(graxia, bodyOf('{ _service { sdl } }'));
			expect(seen).toHaveLength(1);
			expect(seen[0]?.code).toBe('SUBGRAPH_TOKEN_REQUIRED');
			expect(seen[0]?.reason).toBe('the request has no subgraph token');
			expect(JSON.stringify(answer)).not.toContain(seen[0]?.reason);
		});

		test('a refused socket operation: once, with its code and reason, and not in the answer', async () => {
			const seen: Seen[] = [];
			const graxia = subgraph({
				protect: 'federation',
				onRefused: (call) => void seen.push(call),
			});
			const messages = await socketRun(servers, graxia, {}, [
				'{ _service { sdl } }',
			]);
			expect(seen).toHaveLength(1);
			expect(seen[0]?.code).toBe('SUBGRAPH_TOKEN_REQUIRED');
			expect(seen[0]?.reason).toBe('the connection_init payload has no token');
			expect(socketErrorCode(messages.find((m) => m['id'] === '0'))).toBe(
				'SUBGRAPH_TOKEN_REQUIRED',
			);
			expect(JSON.stringify(messages)).not.toContain(seen[0]?.reason);
		});

		test('a throwing callback leaves the refusal unchanged', async () => {
			const graxia = subgraph({
				protect: 'federation',
				onRefused: () => {
					throw new Error('boom');
				},
			});
			const answer = await post(graxia, bodyOf('{ _service { sdl } }'));
			expect(answer.status).toBe(401);
			expect(codeOf(answer)).toBe('SUBGRAPH_TOKEN_REQUIRED');
			const messages = await socketRun(servers, graxia, {}, [
				'{ _service { sdl } }',
			]);
			expect(socketErrorCode(messages.find((m) => m['id'] === '0'))).toBe(
				'SUBGRAPH_TOKEN_REQUIRED',
			);
		});
	});
});

describe('subgraphAuth: options', () => {
	const bad = (options: unknown) => () =>
		subgraphAuth(options as SubgraphAuthOptions);

	test.each([
		['no options', undefined],
		['no name', { keys: [key] }],
		['a name over several lines', { name: 'a\nb', keys: [key] }],
		['no key', { name: NAME, keys: [] }],
		['a short secret', { name: NAME, keys: [{ kid: 'k', secret: 'short' }] }],
		[
			'two keys with one key id',
			{
				name: NAME,
				keys: { current: key, previous: { ...older, kid: key.kid } },
			},
		],
		['an unknown protect', { name: NAME, keys: [key], protect: 'none' }],
		['a negative skew', { name: NAME, keys: [key], skewSeconds: -1 }],
		[
			'a skew that is not a number',
			{ name: NAME, keys: [key], skewSeconds: Number.NaN },
		],
		['an infinite skew', { name: NAME, keys: [key], skewSeconds: Infinity }],
		['a maxTtlSeconds of zero', { name: NAME, keys: [key], maxTtlSeconds: 0 }],
		[
			'an infinite maxTtlSeconds',
			{ name: NAME, keys: [key], maxTtlSeconds: Infinity },
		],
		['a key set without current', { name: NAME, keys: { previous: key } }],
		['a maxBodyBytes of zero', { name: NAME, keys: [key], maxBodyBytes: 0 }],
		[
			'a requireBoundSockets of 1',
			{ name: NAME, keys: [key], requireBoundSockets: 1 },
		],
		[
			'a requireBoundSockets of "yes"',
			{ name: NAME, keys: [key], requireBoundSockets: 'yes' },
		],
	])('%s throws a GraxiaConfigError', (_label, options) => {
		expect(bad(options)).toThrow(GraxiaConfigError);
	});

	test("the window checks are the token verifier's, named subgraphAuth", () => {
		expect(bad({ name: NAME, keys: [key], skewSeconds: -1 })).toThrow(
			'subgraphAuth: "skewSeconds" must be zero or a positive number of seconds, such as 5.',
		);
		expect(bad({ name: NAME, keys: [key], maxTtlSeconds: 0 })).toThrow(
			'subgraphAuth: "maxTtlSeconds" must be a positive number of seconds, such as 300.',
		);
	});

	test('the plugin is named and runs first', () => {
		const plugin = subgraphAuth({ name: NAME, keys: [key] });
		expect(plugin.name).toBe('subgraph-auth');
		expect(plugin.enforce).toBe('pre');
	});
});
