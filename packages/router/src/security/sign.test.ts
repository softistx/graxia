import { describe, expect, test } from 'bun:test';
import { createMemoryCache, GraxiaConfigError } from '@softistx/graxia';
import { subgraphAuth } from '@softistx/graxia-federation';
import { createRouter } from '../create-router';
import { inProcessFixture } from '../in-process.test-util';
import { defineRouterPlugin } from '../plugins/define';
import { signerOf } from './signer';

const TOKEN = 'x-graxia-subgraph-token';
const old = { kid: '2026-10', secret: 'o'.repeat(32) };
const next = { kid: '2026-11', secret: 'n'.repeat(32) };

/** The users app behind `subgraphAuth`, with the keys and the nonce cache given. */
const guarded = (
	keys: Parameters<typeof subgraphAuth>[0]['keys'],
	nonces = false,
) =>
	inProcessFixture({
		auth: {
			users: subgraphAuth({
				name: 'users',
				keys,
				...(nonces ? { nonces: createMemoryCache() } : {}),
			}),
		},
	});

const tokens = (apps: ReturnType<typeof guarded>) =>
	apps.calls.map((call) => call.headers.get(TOKEN) ?? '');

/** A call straight to the subgraph, around the router. */
async function direct(
	apps: ReturnType<typeof guarded>,
	headers: Record<string, string> = {},
) {
	const response = await apps.users.fetch(
		new Request('http://graxia.local/graphql', {
			method: 'POST',
			headers: { 'content-type': 'application/json', ...headers },
			body: JSON.stringify({ query: '{ me { name } }' }),
		}),
	);
	const body = (await response.json()) as {
		errors?: { extensions?: { code?: string } }[];
	};
	return { status: response.status, code: body.errors?.[0]?.extensions?.code };
}

describe('signed headers (v2)', () => {
	const sentTo = (apps: ReturnType<typeof guarded>) => apps.calls.at(-1);

	test('the signer covers the propagated headers, not the transport ones', async () => {
		const apps = inProcessFixture({
			auth: {
				users: subgraphAuth({
					name: 'users',
					keys: [old],
					signedHeaders: ['authorization', 'x-user-id'],
					minTokenVersion: 2,
				}),
			},
		});
		await using router = createRouter({
			subgraphs: { users: apps.users },
			keys: old,
			propagate: { headers: ['authorization', 'x-user-id'] },
			onUnexpected: false,
		});
		await router.ready;
		apps.reset();
		const request = () =>
			new Request('http://router.local/graphql', {
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					authorization: 'Bearer a',
					'x-user-id': '1',
				},
				body: JSON.stringify({ query: '{ me { name } }' }),
			});
		expect(await (await router.fetch(request())).json()).toEqual({
			data: { me: { name: 'Ada' } },
		});
		const call = sentTo(apps);
		const token = call?.headers.get(TOKEN) ?? '';
		const names = Buffer.from(token.split('.')[4] ?? '', 'base64url')
			.toString()
			.split(',');
		expect(names).toContain('authorization');
		expect(names).toContain('x-user-id');
		for (const never of [TOKEN, 'content-length', 'host', 'accept-encoding'])
			expect(names).not.toContain(never);
		// The replay: the captured call with a forged identity is refused.
		const replay = await apps.users.fetch(
			new Request('http://graxia.local/graphql', {
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					[TOKEN]: token,
					authorization: 'Bearer a',
					'x-user-id': '999',
				},
				body: JSON.stringify({ query: '{ me { name } }' }),
			}),
		);
		expect(replay.status).toBe(401);
		await apps.dispose();
	});

	test('signing.version 1 still signs v1', async () => {
		const apps = guarded([old]);
		await using router = createRouter({
			subgraphs: { users: apps.users },
			keys: old,
			signing: { version: 1 },
			onUnexpected: false,
		});
		await router.ready;
		apps.reset();
		await router.execute({ document: '{ me { name } }' });
		expect(tokens(apps)[0]).toStartWith('v1.');
		await apps.dispose();
	});

	test.each([3, 0, '2'])(
		'signing.version %p throws a GraxiaConfigError',
		(version) => {
			expect(() =>
				createRouter({
					subgraphs: { users: { url: 'http://users.local/graphql' } },
					keys: old,
					signing: { version: version as 1 },
					onUnexpected: false,
				}),
			).toThrow(GraxiaConfigError);
		},
	);
});

describe('signing.skipHeaders', () => {
	const names = (apps: ReturnType<typeof guarded>) =>
		Buffer.from(
			apps.calls.at(-1)?.headers.get(TOKEN)?.split('.')[4] ?? '',
			'base64url',
		)
			.toString()
			.split(',');

	test('leaves the named headers out of the coverage, and only them', async () => {
		const apps = guarded([old]);
		await using router = createRouter({
			subgraphs: { users: apps.users },
			keys: old,
			signing: { skipHeaders: ['X-Request-Id'] },
			propagate: { headers: ['x-tenant'] },
			onUnexpected: false,
		});
		await router.ready;
		apps.reset();
		await router.fetch(
			new Request('http://router.local/graphql', {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'x-tenant': 't1' },
				body: JSON.stringify({ query: '{ me { name } }' }),
			}),
		);
		expect(names(apps)).toContain('x-tenant');
		expect(names(apps)).not.toContain('x-request-id');
		await apps.dispose();
	});

	test('by default nothing is skipped', async () => {
		const apps = guarded([old]);
		await using router = createRouter({
			subgraphs: { users: apps.users },
			keys: old,
			onUnexpected: false,
		});
		await router.ready;
		apps.reset();
		await router.execute({ document: '{ me { name } }' });
		expect(names(apps)).toContain('x-request-id');
		await apps.dispose();
	});

	test.each([
		['a string', 'x-request-id'],
		['a bad name', ['bad name']],
		['a number', [1]],
	])('%s throws a GraxiaConfigError', (_label, skipHeaders) => {
		expect(() =>
			createRouter({
				subgraphs: { users: { url: 'http://users.local/graphql' } },
				keys: old,
				signing: { skipHeaders: skipHeaders as never },
				onUnexpected: false,
			}),
		).toThrow(GraxiaConfigError);
	});
});

describe('the headers a token covers are counted at startup', () => {
	const many = (count: number) =>
		Array.from({ length: count }, (_, i) => `x-h${i}`);
	const over = (
		headers: string[],
		signing: Record<string, unknown> = {},
		perSubgraph?: Record<string, { headers: string[] }>,
	) =>
		createRouter({
			subgraphs: { users: { url: 'http://users.local/graphql' } },
			keys: old,
			signing: signing as never,
			propagate: { headers, ...(perSubgraph ? { perSubgraph } : {}) },
			onUnexpected: false,
		});

	test('29 propagated names and the 4 built-ins are one over the cap of 32', () => {
		expect(() => over(many(29))).toThrow(GraxiaConfigError);
		expect(() => over(many(29))).toThrow(/33 headers/);
	});

	test('28 propagated names fit', async () => {
		await using router = over(many(28));
		expect(router).toBeDefined();
	});

	test('skipHeaders brings the count back under the cap', async () => {
		await using router = over(many(30), {
			skipHeaders: ['x-h0', 'x-request-id', 'traceparent'],
		});
		expect(router).toBeDefined();
	});

	test('a name of more than 128 characters is refused at startup', () => {
		expect(() => over(['x'.repeat(129)])).toThrow(/128/);
	});

	test('a subgraph with its own names counts them too', () => {
		expect(() =>
			over(many(20), {}, { users: { headers: many(40).slice(20) } }),
		).toThrow(GraxiaConfigError);
	});

	test('version 1 covers no header: nothing is counted', async () => {
		await using router = over(many(40), { version: 1 });
		expect(router).toBeDefined();
	});
});

describe('nonce and ttl', () => {
	test('a subgraph that keeps a nonce cache accepts the SDL read and every call', async () => {
		const apps = guarded([old], true);
		await using router = createRouter({
			subgraphs: { users: apps.users },
			keys: old,
			onUnexpected: false,
		});
		await router.ready;
		for (let i = 0; i < 3; i++)
			expect(await router.execute({ document: '{ me { name } }' })).toEqual({
				data: { me: { name: 'Ada' } },
			});
		const sent = tokens(apps);
		expect(sent).toHaveLength(4);
		// v2.<kid>.<exp>.<nonce>.<hdrs>.<sig>, a nonce per token.
		for (const token of sent) expect(token.split('.')).toHaveLength(6);
		expect(new Set(sent.map((token) => token.split('.')[3])).size).toBe(4);
		await apps.dispose();
	});

	test('a token the router sent is refused a second time', async () => {
		const apps = guarded([old], true);
		await using router = createRouter({
			subgraphs: { users: apps.users },
			keys: old,
			onUnexpected: false,
		});
		await router.ready;
		apps.reset();
		await router.execute({ document: '{ me { name } }' });
		const [call] = apps.calls;
		const replay = await apps.users.fetch(
			new Request('http://graxia.local/graphql', {
				method: 'POST',
				headers: call?.headers as Headers,
				body: JSON.stringify({
					query: call?.query,
					variables: call?.variables,
				}),
			}),
		);
		expect(replay.status).toBe(401);
		expect(
			((await replay.json()) as { errors: { extensions: { code: string } }[] })
				.errors[0]?.extensions.code,
		).toBe('SUBGRAPH_TOKEN_INVALID');
		await apps.dispose();
	});

	test('each retry of a call is signed again: the subgraph accepts it', async () => {
		const apps = guarded([old], true);
		await using router = createRouter({
			subgraphs: { users: apps.users },
			keys: old,
			onUnexpected: false,
			plugins: [
				defineRouterPlugin({
					name: 'lossy',
					onSubgraphRequest({ attempt, fetch, setFetch }) {
						if (attempt > 1) return;
						// The subgraph answers and spends the nonce; the answer is lost on the way back.
						setFetch(async (url, init) => {
							await fetch(url, init);
							throw new Error('connection reset');
						});
					},
					onSubgraphError: ({ retry }) => retry(),
				}),
			],
		});
		await router.ready;
		apps.reset();
		expect(await router.execute({ document: '{ me { name } }' })).toEqual({
			data: { me: { name: 'Ada' } },
		});
		const sent = tokens(apps);
		expect(sent).toHaveLength(2);
		expect(sent[0]).not.toBe(sent[1]);
		await apps.dispose();
	});

	test('signing.ttlSeconds sets the life of a token', async () => {
		const apps = guarded([old]);
		await using router = createRouter({
			subgraphs: { users: apps.users },
			keys: old,
			signing: { ttlSeconds: 5 },
			onUnexpected: false,
		});
		await router.ready;
		const before = Math.floor(Date.now() / 1000);
		await router.execute({ document: '{ me { name } }' });
		const exp = Number(tokens(apps).at(-1)?.split('.')[2]);
		expect(exp).toBeGreaterThanOrEqual(before + 5);
		expect(exp).toBeLessThanOrEqual(before + 7);
		await apps.dispose();
	});

	test('without signing, a token lives 30 seconds', async () => {
		const apps = guarded([old]);
		await using router = createRouter({
			subgraphs: { users: apps.users },
			keys: old,
			onUnexpected: false,
		});
		await router.ready;
		const before = Math.floor(Date.now() / 1000);
		await router.execute({ document: '{ me { name } }' });
		const exp = Number(tokens(apps).at(-1)?.split('.')[2]);
		expect(exp).toBeGreaterThanOrEqual(before + 30);
		expect(exp).toBeLessThanOrEqual(before + 32);
		await apps.dispose();
	});

	test.each([
		[
			{ signing: { ttlSeconds: 30 } },
			'The signing option of createRouter needs the keys option: without a key no call is signed.',
		],
		[
			{ keys: old, signing: { ttlSeconds: 0 } },
			'signing.ttlSeconds must be a positive number of seconds, such as 30.',
		],
		[
			{ keys: old, signing: 30 },
			'The signing option of createRouter must be an object, such as { ttlSeconds: 30 }.',
		],
	])('refuses %j when the router is created', (options, message) => {
		const apps = guarded([old]);
		const create = () =>
			createRouter({
				subgraphs: { users: apps.users },
				...(options as object),
			});
		expect(create).toThrow(GraxiaConfigError);
		expect(create).toThrow(message);
	});
});

describe('the last built-in', () => {
	test('no hook reads, forges or replaces the token, whatever its enforce', async () => {
		const apps = guarded([old]);
		const seen: (string | null)[] = [];
		const forger = (name: string, enforce?: 'pre' | 'post') =>
			defineRouterPlugin({
				name,
				enforce,
				onSubgraphRequest({ headers }) {
					seen.push(headers.get(TOKEN));
					headers.set(TOKEN, `forged-by-${name}`);
				},
			});
		await using router = createRouter({
			subgraphs: { users: apps.users },
			keys: old,
			plugins: [forger('late', 'post'), forger('early', 'pre')],
			onUnexpected: false,
		});
		await router.ready;
		apps.reset();
		expect(await router.execute({ document: '{ me { name } }' })).toEqual({
			data: { me: { name: 'Ada' } },
		});
		expect(seen).toEqual([null, 'forged-by-early']);
		expect(tokens(apps)[0]).toStartWith('v2.');
		await apps.dispose();
	});

	test('a fetch wrapper that rewrites the body is refused by the subgraph', async () => {
		const apps = guarded([old]);
		await using router = createRouter({
			subgraphs: { users: apps.users },
			keys: old,
			onUnexpected: false,
			plugins: [
				defineRouterPlugin({
					name: 'rewrite',
					onSubgraphRequest({ fetch, setFetch }) {
						setFetch((url, init) =>
							fetch(url, {
								...init,
								body: init.body.replace('me', 'other'),
							}),
						);
					},
				}),
			],
		});
		await router.ready;
		const result = await router.execute({ document: '{ me { name } }' });
		expect(JSON.stringify(result)).toContain('SUBGRAPH_TOKEN_INVALID');
		await apps.dispose();
	});

	test('a hook that answers in place of the subgraph ends the stage: nothing is signed or sent', async () => {
		const apps = guarded([old]);
		await using router = createRouter({
			subgraphs: { users: apps.users },
			keys: old,
			plugins: [
				defineRouterPlugin({
					name: 'stub',
					onSubgraphRequest: ({ respond }) =>
						respond({ data: { me: { name: 'Stub' } } }),
				}),
			],
			onUnexpected: false,
		});
		await router.ready;
		apps.reset();
		expect(await router.execute({ document: '{ me { name } }' })).toEqual({
			data: { me: { name: 'Stub' } },
		});
		expect(apps.calls).toEqual([]);
		await apps.dispose();
	});
});

describe('end to end with subgraphAuth', () => {
	test('a call that does not come from the router is refused', async () => {
		const apps = guarded([old]);
		await using router = createRouter({
			subgraphs: { users: apps.users },
			keys: old,
			onUnexpected: false,
		});
		await router.ready;
		expect(await router.execute({ document: '{ me { name } }' })).toEqual({
			data: { me: { name: 'Ada' } },
		});
		expect(await direct(apps)).toEqual({
			status: 401,
			code: 'SUBGRAPH_TOKEN_REQUIRED',
		});
		expect(await direct(apps, { [TOKEN]: 'v1.bad.token' })).toEqual({
			status: 401,
			code: 'SUBGRAPH_TOKEN_INVALID',
		});
		// A real token, for another body.
		expect(await direct(apps, { [TOKEN]: tokens(apps).at(-1) ?? '' })).toEqual({
			status: 401,
			code: 'SUBGRAPH_TOKEN_INVALID',
		});
		await apps.dispose();
	});

	test('a token a client sends to the router never reaches a subgraph', async () => {
		const apps = guarded([old]);
		await using router = createRouter({
			subgraphs: { users: apps.users },
			keys: old,
			onUnexpected: false,
		});
		await router.ready;
		apps.reset();
		const response = await router.fetch(
			new Request('http://router.local/graphql', {
				method: 'POST',
				headers: { 'content-type': 'application/json', [TOKEN]: 'forged' },
				body: JSON.stringify({ query: '{ me { name } }' }),
			}),
		);
		expect(await response.json()).toEqual({ data: { me: { name: 'Ada' } } });
		expect(tokens(apps)).toHaveLength(1);
		expect(tokens(apps)[0]).toStartWith('v2.');
		await apps.dispose();
	});

	test('rotation: old key, both keys, new key, with no failed request', async () => {
		// 1. The subgraph learns the new key first; the router still signs with the old one.
		const apps = guarded({ current: next, previous: old });
		const failures: unknown[] = [];
		const routerOf = async (keys: {
			current: typeof old;
			previous?: typeof old;
		}) => {
			const router = createRouter({
				subgraphs: { users: apps.users },
				keys,
				onUnexpected: (error) => failures.push(error),
			});
			await router.ready;
			return router;
		};
		const ask = async (router: Awaited<ReturnType<typeof routerOf>>) => {
			const result = await router.execute({ document: '{ me { name } }' });
			if (result.errors) failures.push(result.errors);
		};
		await using before = await routerOf({ current: old });
		// 2. A second router process starts with the new key while the first still serves.
		await using after = await routerOf({ current: next, previous: old });
		await Promise.all(
			Array.from({ length: 20 }, (_, i) => ask(i % 2 ? before : after)),
		);
		expect(failures).toEqual([]);
		const kids = new Set(
			tokens(apps).map((token) => atob(token.split('.')[1] ?? '')),
		);
		expect([...kids].sort()).toEqual(['2026-10', '2026-11']);
		await apps.dispose();

		// 3. Once every router signs with the new key, the subgraph drops the old one.
		const strict = guarded({ current: next });
		await using current = createRouter({
			subgraphs: { users: strict.users },
			keys: { current: next, previous: old },
			onUnexpected: false,
		});
		await current.ready;
		expect(await current.execute({ document: '{ me { name } }' })).toEqual({
			data: { me: { name: 'Ada' } },
		});
		const stale = createRouter({
			subgraphs: { users: strict.users },
			keys: old,
			onUnexpected: false,
		});
		await expect(stale.ready).rejects.toThrow('SUBGRAPH_TOKEN_INVALID');
		await stale.dispose();
		await strict.dispose();
	});
});

describe('signing.bindSocketOperation', () => {
	const SUBSCRIBE = JSON.stringify({
		query: 'subscription Joined($r: String) { userJoined { id } }',
		operationName: 'Joined',
		variables: { b: 1, a: 2 },
	});
	const call = {
		ws: true,
		headers: new Headers({ accept: 'application/json' }),
	};

	test('signs a v3 socket token over the subscribe payload', async () => {
		const sign = signerOf(old, { bindSocketOperation: true });
		const token = (await sign?.('feed', SUBSCRIBE, call)) ?? '';
		expect(token).toStartWith('v3.');
		// SHA-256 of the canonical {operationName, query, variables}, computed
		// outside the router (node:crypto).
		expect(token.split('.').at(-2)).toBe(
			'UcO7dEIJKduJQyWiTh3Q-xxyGqyilLIaqDXisRvdvtQ',
		);
		// A call over HTTP is unchanged.
		expect(await sign?.('feed', '{}', { headers: call.headers })).toStartWith(
			'v2.',
		);
	});

	test('a socket without upgrade headers is still bound, never an unbound v2 token', async () => {
		const sign = signerOf(old, { bindSocketOperation: true });
		const token = (await sign?.('feed', SUBSCRIBE, { ws: true })) ?? '';
		expect(token).toStartWith('v3.');
	});

	test('is off by default: a socket token stays v2', async () => {
		const sign = signerOf(old, undefined);
		expect(await sign?.('feed', SUBSCRIBE, call)).toStartWith('v2.');
	});

	test('needs a v2 token: version 1 throws a GraxiaConfigError', () => {
		expect(() =>
			createRouter({
				subgraphs: { users: { url: 'http://users.local/graphql' } },
				keys: old,
				signing: { version: 1, bindSocketOperation: true },
				onUnexpected: false,
			}),
		).toThrow(GraxiaConfigError);
	});

	test.each([1, 'yes'])('%p is not a boolean', (value) => {
		expect(() =>
			createRouter({
				subgraphs: { users: { url: 'http://users.local/graphql' } },
				keys: old,
				signing: { bindSocketOperation: value as unknown as boolean },
				onUnexpected: false,
			}),
		).toThrow(GraxiaConfigError);
	});
});
