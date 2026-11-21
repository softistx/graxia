import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { GraxiaConfigError } from '@softistx/graxia';
import { createRouter } from './create-router';
import { type Fixture, startFixture } from './fixtures.test-util';
import {
	type InProcessFixture,
	inProcessFixture,
} from './in-process.test-util';
import { PRODUCTS, USERS } from './subgraphs.test-util';

let fx: Fixture;
let apps: InProcessFixture;

beforeAll(async () => {
	fx = await startFixture();
	apps = inProcessFixture();
});
afterAll(async () => {
	await apps.dispose();
	await fx.stop();
});

const ME = '{ me { name } }';
// What the types refuse, as plain JavaScript would pass it.
const untyped = createRouter as (
	options: any,
) => ReturnType<typeof createRouter>;

describe('a mix of apps and urls', () => {
	test('an app and a url compose into one supergraph, the url asked for its SDL', async () => {
		fx.reset();
		await using router = createRouter({
			subgraphs: {
				users: apps.users,
				products: { url: fx.urls.products },
				reviews: { url: fx.urls.reviews, timeoutMs: 2_000 },
			},
		});
		await router.ready;
		expect(fx.calls.map((call) => call.query)).toEqual([
			'{ _service { sdl } }',
			'{ _service { sdl } }',
		]);
		const result = await router.execute({
			document: '{ products { reviews { author { name } } } }',
		});
		expect(result.errors).toBeUndefined();
		expect(result.data?.['products'][0].reviews[0].author).toEqual({
			name: 'Ada',
		});
	});

	test('the sdl of a url entry is used as given: the subgraph is not asked', async () => {
		fx.reset();
		await using router = createRouter({
			subgraphs: {
				users: { url: fx.urls.users, sdl: USERS },
				products: { url: fx.urls.products, sdl: PRODUCTS },
			},
		});
		await router.ready;
		expect(fx.calls).toEqual([]);
		const result = await router.execute({ document: ME });
		expect(result).toEqual({ data: { me: { name: 'Ada' } } });
	});

	test('over a supergraph, an app takes the place of the url of its subgraph', async () => {
		fx.reset();
		apps.reset();
		await using router = createRouter({
			supergraph: fx.supergraphSdl,
			subgraphs: { users: apps.users },
		});
		expect(router.schema).toBeDefined();
		const result = await router.execute({ document: ME });
		expect(result).toEqual({ data: { me: { name: 'Ada' } } });
		expect(apps.calls.map((call) => call.subgraph)).toEqual(['users']);
		expect(fx.calls).toEqual([]);
	});
});

describe('before the supergraph is composed', () => {
	test('schema and the other members that cannot wait say to await ready', async () => {
		await using router = createRouter({ subgraphs: { users: apps.users } });
		for (const member of ['schema', 'limits', 'websocket'] as const)
			expect(() => router[member]).toThrow(
				new GraxiaConfigError(
					`The router has not composed its subgraphs yet: await router.ready before using router.${member}.`,
				),
			);
		expect(() => router.serve({ port: 0 })).toThrow(/router\.serve\.$/);
		await router.ready;
		expect(router.limits.bodyBytes).toBeGreaterThan(0);
	});

	test('fetch and execute wait for it', async () => {
		await using router = createRouter({ subgraphs: { users: apps.users } });
		const result = await router.execute({ document: ME });
		expect(result).toEqual({ data: { me: { name: 'Ada' } } });
	});
});

describe('a start that fails', () => {
	const clash = {
		users: { url: 'http://users.local/graphql', sdl: USERS },
		accounts: { url: 'http://accounts.local/graphql', sdl: USERS },
	};

	test('ready rejects with the composition errors in the readable format, and they are reported', async () => {
		const reported: unknown[] = [];
		const router = createRouter({
			subgraphs: clash,
			onUnexpected: (error, info) => reported.push([error, info.phase]),
		});
		const error = await router.ready.catch((reason: unknown) => reason);
		expect(error).toBeInstanceOf(GraxiaConfigError);
		const { message, cause } = error as GraxiaConfigError;
		expect(message).toMatch(
			/^The subgraphs do not compose \(\d+ errors?\)\.\n\n/,
		);
		expect(message).toContain('subgraph "users"');
		expect(message).toContain('  Fix: ');
		expect(cause).toBeArray();
		expect(reported).toEqual([[error, 'setup']]);
		expect(() => router.schema).toThrow(error as Error);
		await expect(router.execute({ document: ME })).rejects.toBe(error);
		await router.dispose();
	});

	test('fetch answers a 500 that says nothing of the cause', async () => {
		const router = createRouter({ subgraphs: clash, onUnexpected: false });
		const response = await router.fetch(
			new Request('http://router.local/graphql', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ query: ME }),
			}),
		);
		expect(response.status).toBe(500);
		expect(await response.json()).toEqual({
			errors: [
				{
					message: 'Unexpected error.',
					extensions: { code: 'INTERNAL_SERVER_ERROR' },
				},
			],
		});
	});

	test('a subgraph that cannot be reached fails the start, naming it', async () => {
		const router = createRouter({
			subgraphs: { users: { url: 'http://127.0.0.1:1/graphql' } },
			onUnexpected: false,
		});
		await expect(router.ready).rejects.toThrow(
			'The router could not read the SDL of the users subgraph: The users subgraph could not be reached at http://127.0.0.1:1/graphql. Check that',
		);
	});

	test('an app that is not a federation subgraph fails the start', async () => {
		const router = createRouter({
			subgraphs: { users: { fetch: () => Response.json({ data: {} }) } },
			onUnexpected: false,
		});
		await expect(router.ready).rejects.toThrow(
			'The router could not read the SDL of the users subgraph: its answer has no _service.sdl. Check that',
		);
	});
});

describe('an option createGraxia refuses', () => {
	const PATH = 'path must start with "/" (or be false)';

	test('over a supergraph, createRouter throws it', () => {
		expect(() =>
			createRouter({ supergraph: fx.supergraphSdl, path: 'graphql' }),
		).toThrow(PATH);
	});

	test('composing at start, ready rejects with it: core checks it when it is given the schema', async () => {
		const reported: unknown[] = [];
		const router = createRouter({
			subgraphs: { users: { url: 'http://users.local/graphql', sdl: USERS } },
			path: 'graphql',
			onUnexpected: (error, info) => reported.push([error, info.phase]),
		});
		const error = await router.ready.catch((reason: unknown) => reason);
		expect(error).toBeInstanceOf(GraxiaConfigError);
		expect((error as Error).message).toBe(PATH);
		expect(reported).toEqual([[error, 'setup']]);
	});
});

describe('options that are refused at once', () => {
	test.each([
		[
			{},
			/^createRouter needs the supergraph option \(the supergraph SDL, as a string\) or the subgraphs option/,
		],
		[{ subgraphs: {} }, /^createRouter needs the supergraph option/],
		[
			{ subgraphs: { users: 'http://users.local' } },
			'subgraphs.users must be an app (an object with a fetch function), { app } or { url }.',
		],
		[
			{ subgraphs: { users: { app: {} } } },
			'subgraphs.users must be an app (an object with a fetch function), { app } or { url }.',
		],
		[
			{ subgraphs: { users: { app: { fetch() {} }, path: 'graphql' } } },
			'subgraphs.users.path must start with "/", like the path option of the app; got "graphql".',
		],
		[{ subgraphs: { users: {} } }, /^The users subgraph has no usable url/],
		[
			{ subgraphs: { users: { app: { fetch() {} }, url: 'http://u.local/' } } },
			'subgraphs.users has both app and url: an app is called in this process and gives its own SDL. Keep app, or keep url (with sdl) to call the subgraph over HTTP.',
		],
		[
			{ subgraphs: { users: { app: { fetch() {} }, sdl: 'type Query' } } },
			/^subgraphs\.users has both app and sdl: /,
		],
		[
			{ subgraphs: { users: { fetch() {} } }, forwardSubgraphErrors: 'all' },
			"forwardSubgraphErrors must be 'coded' or 'verbatim'; got \"all\".",
		],
		[
			{ subgraphs: { users: { fetch() {} } }, subgraphTimeoutMs: 0 },
			/^subgraphTimeoutMs must be a whole number of milliseconds from 1 to \d+; got 0\.$/,
		],
		[
			{ subgraphs: { users: { app: { fetch() {} }, timeoutMs: 1.5 } } },
			/^subgraphs\.users\.timeoutMs must be a whole number of milliseconds from 1 to \d+; got 1\.5\.$/,
		],
		[
			{ subgraphs: { users: { fetch() {} } }, keys: 'secret' },
			'The keys option of createRouter must be a subgraph key, { kid, secret }, or a key set, { current, previous? }.',
		],
	])('%j', (options, message) => {
		expect(() => untyped(options)).toThrow(GraxiaConfigError);
		expect(() => untyped(options)).toThrow(message);
	});
});
