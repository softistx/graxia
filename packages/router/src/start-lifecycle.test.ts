import { afterAll, describe, expect, spyOn, test } from 'bun:test';
import { GraxiaConfigError, GraxiaExecuteError } from '@softistx/graxia';
import { composeSupergraph } from '@softistx/graxia-federation/compose';
import { createRouter } from './create-router';
import { inProcessTransport } from './executor/in-process';
import { inProcessFixture } from './in-process.test-util';
import { defineRouterPlugin } from './plugins/define';
import { USERS } from './subgraphs.test-util';

const apps = inProcessFixture();
afterAll(() => apps.dispose());

const ME = '{ me { name } }';
const post = () =>
	new Request('http://router.local/graphql', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ query: ME }),
	});
const DISPOSED =
	'The router was disposed before it composed its subgraphs: create it again.';
const clash = {
	users: { url: 'http://users.local/graphql', sdl: USERS },
	accounts: { url: 'http://accounts.local/graphql', sdl: USERS },
};

describe('requests around the start', () => {
	test('a fetch issued before ready is answered once the supergraph is composed', async () => {
		await using router = createRouter({ subgraphs: { users: apps.users } });
		const pending = router.fetch(post());
		expect(() => router.schema).toThrow(/await router\.ready/);
		const response = await pending;
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ data: { me: { name: 'Ada' } } });
	});

	test('dispose right after createRouter resolves, and a later fetch meets a disposed router', async () => {
		const router = createRouter({ subgraphs: { users: apps.users } });
		await router.dispose();
		const response = await router.fetch(post());
		expect(response.status).toBe(503);
		await expect(router.execute({ document: ME })).rejects.toThrow();
	});

	test('dispose during a pending start gives up the SDL reads instead of waiting for them', async () => {
		const { promise: aborted, resolve } = Promise.withResolvers<boolean>();
		const received = Promise.withResolvers<void>();
		const reported: unknown[] = [];
		// Never answers: without the abort, dispose would wait for the 30 s timeout.
		const stuck = {
			fetch: (request: Request) => {
				request.signal.addEventListener('abort', () => resolve(true));
				received.resolve();
				return new Promise<Response>(() => {});
			},
		};
		const router = createRouter({
			subgraphs: { users: stuck },
			onUnexpected: (error) => reported.push(error),
		});
		await received.promise;
		const started = performance.now();
		await router.dispose();
		expect(performance.now() - started).toBeLessThan(1_000);
		expect(await aborted).toBe(true);
		const reason = await router.ready.catch((error: unknown) => error);
		expect(reason).toBeInstanceOf(GraxiaConfigError);
		expect((reason as Error).message).toBe(DISPOSED);
		expect(() => router.schema).toThrow(reason as Error);
		// Giving up is not a failure: nothing is reported, and requests meet a disposed router.
		expect(reported).toEqual([]);
		// The same answer as a router disposed once it had started, which is core's.
		await using disposed = createRouter({ subgraphs: { users: apps.users } });
		await disposed.ready;
		await disposed.dispose();
		const expected = await disposed.fetch(post());
		const response = await router.fetch(post());
		expect(response.status).toBe(503);
		expect(response.status).toBe(expected.status);
		// But for the request id, which an instance gives and a router without one cannot.
		const { 'x-request-id': id, ...headers } = Object.fromEntries(
			expected.headers,
		);
		expect(id).toBeString();
		expect(Object.fromEntries(response.headers)).toEqual(headers);
		expect(await response.json()).toEqual(await expected.json());
		const refused = await router
			.execute({ document: ME })
			.catch((error: unknown) => error);
		expect(refused).toBeInstanceOf(GraxiaExecuteError);
		expect((refused as GraxiaExecuteError).status).toBe(503);
		await router.dispose();
	});

	test('a url subgraph that never answers: dispose gives the read up, and the reason is the disposal', async () => {
		const received = Promise.withResolvers<void>();
		using server = Bun.serve({
			port: 0,
			fetch: () => {
				received.resolve();
				return new Promise<Response>(() => {});
			},
		});
		const reported: unknown[] = [];
		const router = createRouter({
			subgraphs: { users: { url: `${server.url}graphql` } },
			onUnexpected: (error) => reported.push(error),
		});
		await received.promise;
		await router.dispose();
		const reason = await router.ready.catch((error: unknown) => error);
		expect(reason).toBeInstanceOf(GraxiaConfigError);
		expect((reason as Error).message).toBe(DISPOSED);
		expect((await router.fetch(post())).status).toBe(503);
		expect(reported).toEqual([]);
	});

	test('a router whose subgraphs all give their sdl, disposed in the same tick', async () => {
		const reported: unknown[] = [];
		const router = createRouter({
			subgraphs: { users: { url: 'http://users.local/graphql', sdl: USERS } },
			onUnexpected: (error) => reported.push(error),
		});
		await router.dispose();
		const reason = await router.ready.catch((error: unknown) => error);
		expect(reason).toBeInstanceOf(GraxiaConfigError);
		expect((reason as Error).message).toBe(DISPOSED);
		expect((await router.fetch(post())).status).toBe(503);
		expect(reported).toEqual([]);
	});

	test('dispose resolves when the start failed', async () => {
		const router = createRouter({ subgraphs: clash, onUnexpected: false });
		await router.dispose();
		await expect(router.ready).rejects.toThrow(GraxiaConfigError);
	});
});

describe('the plugins of a router around its start', () => {
	/** A plugin that logs its `setup`, `onSupergraph` and `onDispose` under its name. */
	const logging = (name: string, log: string[], setup?: () => unknown) =>
		defineRouterPlugin({
			name,
			setup: async () => {
				log.push(`${name} setup`);
				await setup?.();
			},
			onSupergraph: () => {
				log.push(`${name} supergraph`);
			},
			onDispose: () => {
				log.push(`${name} dispose`);
			},
		});

	test('a start cancelled while composing runs no setup, onSupergraph or onDispose', async () => {
		const received = Promise.withResolvers<void>();
		const stuck = {
			fetch: () => {
				received.resolve();
				return new Promise<Response>(() => {});
			},
		};
		const log: string[] = [];
		const router = createRouter({
			subgraphs: { users: stuck },
			plugins: [logging('a', log)],
			onUnexpected: false,
		});
		await received.promise;
		await router.dispose();
		await expect(router.ready).rejects.toThrow(DISPOSED);
		expect(log).toEqual([]);
	});

	test('dispose during a pending setup waits for it, then disposes', async () => {
		const entered = Promise.withResolvers<void>();
		const gate = Promise.withResolvers<void>();
		const log: string[] = [];
		const router = createRouter({
			subgraphs: { users: apps.users },
			plugins: [
				defineRouterPlugin({
					name: 'pool',
					setup: async () => {
						entered.resolve();
						await gate.promise;
						log.push('setup');
					},
					onDispose: () => {
						log.push('dispose');
					},
				}),
			],
			onUnexpected: false,
		});
		await entered.promise;
		const disposed = router.dispose();
		await Bun.sleep(5);
		expect(log).toEqual([]);
		gate.resolve();
		await disposed;
		expect(log).toEqual(['setup', 'dispose']);
	});

	test('a setup that fails: only the plugins set up are disposed of, and requests answer a masked 500', async () => {
		const log: string[] = [];
		const router = createRouter({
			subgraphs: { users: apps.users },
			plugins: [
				logging('a', log),
				logging('b', log, () => {
					throw new Error('the pool is down');
				}),
			],
			onUnexpected: false,
		});
		await expect(router.ready).rejects.toThrow();
		const response = await router.fetch(post());
		expect(response.status).toBe(500);
		const body = await response.text();
		expect(body).not.toContain('pool');
		expect(JSON.parse(body).errors[0].message).toBe('Unexpected error.');
		await router.dispose();
		expect(log).toEqual(['a setup', 'b setup', 'a dispose']);
	});
});

describe('reporting a start that fails', () => {
	test('an onUnexpected that throws is swallowed: the failure stays the composition error', async () => {
		let calls = 0;
		const router = createRouter({
			subgraphs: clash,
			onUnexpected: () => {
				calls += 1;
				throw new Error('the reporter is down');
			},
		});
		await expect(router.ready).rejects.toThrow(/^The subgraphs do not compose/);
		expect(calls).toBe(1);
		expect((await router.fetch(post())).status).toBe(500);
	});

	test('without onUnexpected the failure is printed, outside production', async () => {
		const printed = spyOn(console, 'error').mockImplementation(() => {});
		try {
			const router = createRouter({ subgraphs: clash });
			const error = await router.ready.catch((reason: unknown) => reason);
			expect(printed.mock.calls).toEqual([
				['[graxia] the router could not start', error],
			]);
		} finally {
			printed.mockRestore();
		}
	});

	test('one SDL that cannot be read cancels the other reads', async () => {
		const { promise: cancelled, resolve } = Promise.withResolvers<boolean>();
		const slow = {
			fetch: (request: Request) => {
				request.signal.addEventListener('abort', () => resolve(true));
				return new Promise<Response>(() => {});
			},
		};
		const router = createRouter({
			subgraphs: {
				users: { fetch: () => Response.json({ data: {} }) },
				reviews: slow,
			},
			onUnexpected: false,
		});
		await expect(router.ready).rejects.toThrow(
			/^The router could not read the SDL of the users subgraph/,
		);
		expect(await cancelled).toBe(true);
	});
});

describe('keys are checked when the router is created', () => {
	const short =
		'The secret of the subgraph key "2026-11" must be at least 32 bytes; generate one with crypto.getRandomValues(new Uint8Array(32)).';

	test('over a supergraph, a secret that is too short throws', async () => {
		const composed = await composeSupergraph([
			{ name: 'users', url: 'http://users.local/graphql', typeDefs: USERS },
		]);
		if (!composed.ok) throw new Error('the fixture does not compose');
		const supergraph = composed.supergraphSdl;
		const create =
			(keys: NonNullable<Parameters<typeof createRouter>[0]['keys']>) => () =>
				createRouter({ supergraph, keys });
		expect(create({ kid: '2026-11', secret: 'short' })).toThrow(
			new GraxiaConfigError(short),
		);
		expect(
			create({ current: { kid: '2026-11', secret: new Uint8Array(8) } }),
		).toThrow(new GraxiaConfigError(short));
		expect(create({ kid: '', secret: 'a'.repeat(32) })).toThrow(
			new GraxiaConfigError(
				'A subgraph key needs a "kid": one line of 1 to 128 characters, such as "2026-11".',
			),
		);
	});

	test('over subgraphs, a key set whose current key is bad throws', () => {
		expect(() =>
			createRouter({
				subgraphs: { users: apps.users },
				keys: { current: { kid: '2026-11', secret: 'short' } },
			}),
		).toThrow(new GraxiaConfigError(short));
	});
});

describe('the in-process transport', () => {
	const URL = 'http://graxia.local/graphql';
	const LIMIT = { subgraph: 'users', maxBytes: 1024 };
	const init = (signal: AbortSignal) =>
		({ method: 'POST', headers: {}, body: '{}', signal }) as const;
	const target = (fetch: () => Response | Promise<Response>) => ({
		fetch,
		path: '/graphql',
		serverContext: undefined,
	});

	test('a call whose signal is already aborted never reaches the app', async () => {
		let reached = 0;
		const transport = inProcessTransport(
			target(() => {
				reached += 1;
				return new Response('{}');
			}),
			LIMIT,
		);
		const reason = new Error('left');
		await expect(transport(URL, init(AbortSignal.abort(reason)))).rejects.toBe(
			reason,
		);
		expect(reached).toBe(0);
	});

	test('a body that never ends is cut by the signal', async () => {
		const endless = new ReadableStream<Uint8Array>({ start() {} });
		const transport = inProcessTransport(
			target(() => new Response(endless)),
			LIMIT,
		);
		const abort = new AbortController();
		const call = transport(URL, init(abort.signal));
		const reason = new Error('too slow');
		setTimeout(() => abort.abort(reason), 5);
		await expect(call).rejects.toBe(reason);
	});
});
