import { afterAll, describe, expect, spyOn, test } from 'bun:test';
import { GraxiaConfigError } from '@softistx/graxia';
import { composeSupergraph } from '@softistx/graxia-federation/compose';
import { createRouter } from './create-router';
import { inProcessTransport } from './executor/in-process';
import { inProcessFixture } from './in-process.test-util';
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

	test('dispose resolves when the start failed', async () => {
		const router = createRouter({ subgraphs: clash, onUnexpected: false });
		await router.dispose();
		await expect(router.ready).rejects.toThrow(GraxiaConfigError);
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
		);
		const reason = new Error('left');
		await expect(transport(URL, init(AbortSignal.abort(reason)))).rejects.toBe(
			reason,
		);
		expect(reached).toBe(0);
	});

	test('a body that never ends is cut by the signal', async () => {
		const endless = new ReadableStream<Uint8Array>({ start() {} });
		const transport = inProcessTransport(target(() => new Response(endless)));
		const abort = new AbortController();
		const call = transport(URL, init(abort.signal));
		const reason = new Error('too slow');
		setTimeout(() => abort.abort(reason), 5);
		await expect(call).rejects.toBe(reason);
	});
});
