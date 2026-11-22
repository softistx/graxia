import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from 'bun:test';
import { createGraxia, GraxiaConfigError } from '@softistx/graxia';
import { subgraphAuth } from '@softistx/graxia-federation';
import { createRouter } from './create-router';
import { SubgraphError } from './errors';
import {
	forbidSockets,
	type InProcessFixture,
	inProcessFixture,
} from './in-process.test-util';
import type { RouterOptions } from './options';
import { defineRouterPlugin } from './plugins/define';
import { usersSchema } from './subgraphs.test-util';

let fx: InProcessFixture;
let allowSockets: () => void;

beforeAll(() => {
	allowSockets = forbidSockets();
	fx = inProcessFixture();
});
beforeEach(() => fx.reset());
afterAll(async () => {
	await fx.dispose();
	allowSockets();
});

type Edge = Omit<RouterOptions, 'supergraph' | 'subgraphs'>;

/** A router over the fixture's apps, ready, with what it reported. */
async function routerWith(options: Edge = {}, usersTimeoutMs?: number) {
	const unexpected: unknown[] = [];
	const router = createRouter({
		subgraphs: {
			users: { app: fx.users, timeoutMs: usersTimeoutMs ?? 5_000 },
			products: fx.products,
		},
		onUnexpected: (error) => unexpected.push(error),
		...options,
	});
	await router.ready;
	return { router, unexpected, [Symbol.asyncDispose]: () => router.dispose() };
}

/** Builds the router as a production process would, then restores `NODE_ENV`. */
async function inProduction(options: Edge = {}, usersTimeoutMs?: number) {
	const before = process.env['NODE_ENV'];
	process.env['NODE_ENV'] = 'production';
	try {
		return await routerWith(options, usersTimeoutMs);
	} finally {
		if (before === undefined) delete process.env['NODE_ENV'];
		else process.env['NODE_ENV'] = before;
	}
}

describe('when an in-process subgraph fails', () => {
	test('an error it exposes is forwarded with its code, its message and its fix', async () => {
		await using at = await routerWith();
		const result = await at.router.execute({ document: '{ missing }' });
		expect(result.data).toEqual({ missing: null });
		expect(result.errors?.[0]?.message).toBe('No such thing.');
		expect(result.errors?.[0]?.extensions).toMatchObject({
			code: 'NOT_FOUND',
			fix: 'Ask for another.',
		});
	});

	test('SUBGRAPH_TIMEOUT past its timeout, without waiting for the app', async () => {
		fx.knobs.slowMs = 300;
		await using at = await routerWith({ maskErrors: false }, 40);
		const started = performance.now();
		const result = await at.router.execute({ document: '{ slow }' });
		expect(performance.now() - started).toBeLessThan(250);
		expect(result.data).toEqual({ slow: null });
		expect(result.errors?.[0]?.message).toBe(
			'The users subgraph did not answer within 40 ms.',
		);
		expect(result.errors?.[0]?.extensions?.['code']).toBe('SUBGRAPH_TIMEOUT');
	});

	test('SUBGRAPH_UNAVAILABLE when the fetch of the app throws', async () => {
		let down = false;
		const users = {
			fetch: (request: Request) => {
				if (down) throw new Error('the app is gone');
				return fx.users.fetch(request);
			},
		};
		await using router = createRouter({
			subgraphs: { users },
			maskErrors: false,
			onUnexpected: false,
		});
		await router.ready;
		down = true;
		const result = await router.execute({ document: '{ me { name } }' });
		expect(result.errors?.[0]?.message).toBe(
			'The users subgraph could not be reached in process.',
		);
		expect(result.errors?.[0]?.extensions?.['code']).toBe(
			'SUBGRAPH_UNAVAILABLE',
		);
	});

	test('in production a failure is masked like any unexpected error, and reported', async () => {
		fx.knobs.slowMs = 300;
		await using at = await inProduction({ introspection: true }, 40);
		const result = await at.router.execute({ document: '{ slow }' });
		const [error] = result.errors ?? [];
		expect(error?.message).toBe('Unexpected error.');
		expect(error?.extensions?.['code']).toBe('INTERNAL_SERVER_ERROR');
		expect(JSON.stringify(result)).not.toContain('users');
		const reported = at.unexpected[0] as SubgraphError;
		expect(reported).toBeInstanceOf(SubgraphError);
		expect(reported.code).toBe('SUBGRAPH_TIMEOUT');
	});

	test('in production the message of a subgraph crash never reaches the client', async () => {
		await using at = await inProduction();
		const result = await at.router.execute({ document: '{ crash }' });
		expect(result.data).toEqual({ crash: null });
		expect(JSON.stringify(result)).not.toContain('database');
	});
});

describe('signed calls', () => {
	const key = { kid: '2026-11', secret: 'a'.repeat(32) };
	const guarded = () =>
		inProcessFixture({
			auth: { users: subgraphAuth({ name: 'users', keys: { current: key } }) },
		});

	test('with keys, the SDL read and every call carry a token the subgraph accepts', async () => {
		const apps = guarded();
		await using router = createRouter({
			subgraphs: { users: apps.users },
			keys: { current: key },
			onUnexpected: false,
		});
		await router.ready;
		const result = await router.execute({ document: '{ me { name } }' });
		expect(result).toEqual({ data: { me: { name: 'Ada' } } });
		expect(apps.calls).toHaveLength(2);
		for (const call of apps.calls)
			expect(call.headers.get('x-graxia-subgraph-token')).toBeString();
		await apps.dispose();
	});

	test('with keys, a token a hook sets is overwritten: the subgraph accepts the call', async () => {
		const apps = guarded();
		await using router = createRouter({
			subgraphs: { users: apps.users },
			keys: { current: key },
			plugins: [
				defineRouterPlugin({
					name: 'forger',
					onSubgraphRequest: ({ headers }) => {
						headers.set('x-graxia-subgraph-token', 'forged');
					},
				}),
			],
			onUnexpected: false,
		});
		await router.ready;
		apps.reset();
		const result = await router.execute({ document: '{ me { name } }' });
		expect(result).toEqual({ data: { me: { name: 'Ada' } } });
		const sent = apps.calls.map((call) =>
			call.headers.get('x-graxia-subgraph-token'),
		);
		expect(sent).toHaveLength(1);
		expect(sent[0]).toBeString();
		expect(sent[0]).not.toBe('forged');
		await apps.dispose();
	});

	test('without keys, a subgraph that asks for a token fails the start with its refusal', async () => {
		const apps = guarded();
		const router = createRouter({
			subgraphs: { users: apps.users },
			onUnexpected: false,
		});
		await expect(router.ready).rejects.toThrow(
			/^The router could not read the SDL of the users subgraph: it answered ".*" \(SUBGRAPH_TOKEN_REQUIRED\)\. Check that/,
		);
		await router.dispose();
		await apps.dispose();
	});

	test('a key that cannot sign is refused when the router is created', () => {
		expect(() =>
			createRouter({
				subgraphs: { users: fx.users },
				keys: { kid: 'short', secret: 'too short' },
			}),
		).toThrow(
			new GraxiaConfigError(
				'The secret of the subgraph key "short" must be at least 32 bytes; generate one with crypto.getRandomValues(new Uint8Array(32)).',
			),
		);
	});
});

describe('host context', () => {
	test('serverContext is what each call hands the app, on its path', async () => {
		const seen: string[] = [];
		const app = createGraxia<{ tenant: string }>()({
			schema: usersSchema({ names: { u1: 'Ada' }, prices: {} }, fx.knobs, []),
			path: '/internal/graphql',
			context: ({ serverContext }) => {
				seen.push(serverContext.tenant);
				return {};
			},
		});
		await using router = createRouter({
			subgraphs: {
				users: {
					app,
					path: '/internal/graphql',
					serverContext: { tenant: 'acme' },
				},
			},
		});
		await router.ready;
		const result = await router.execute({ document: '{ me { name } }' });
		expect(result).toEqual({ data: { me: { name: 'Ada' } } });
		expect(seen).toEqual(['acme', 'acme']);
		await app.dispose();
	});
});
