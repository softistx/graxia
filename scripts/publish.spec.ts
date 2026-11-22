import { describe, expect, test } from 'bun:test';
import {
	inDependencyOrder,
	isAlreadyPublishedError,
	isPublished,
	releaseBlockers,
	workspaceRanges,
} from './publish';

describe('publish', () => {
	test('finds a workspace: range a pack left behind', () => {
		expect(
			workspaceRanges({
				name: 'x',
				peerDependencies: {
					'@softistx/graxia': 'workspace:^',
					graphql: '^17.0.0',
				},
			}),
		).toEqual(['peerDependencies.@softistx/graxia: workspace:^']);
		expect(workspaceRanges({ peerDependencies: { a: '^0.2.0' } })).toEqual([]);
	});

	test('orders dependencies first', () => {
		const order = inDependencyOrder([
			{ name: 'redis', deps: ['core', 'graphql'] },
			{ name: 'core', deps: ['graphql'] },
		]);
		expect(order.map((p) => p.name)).toEqual(['core', 'redis']);
	});

	test('reads the version from the registry document', async () => {
		const ok = (async () =>
			Response.json({ versions: { '0.1.0': {} } })) as unknown as typeof fetch;
		const missing = (async () =>
			new Response('', { status: 404 })) as unknown as typeof fetch;
		expect(await isPublished('@a/b', '0.1.0', ok)).toBe(true);
		expect(await isPublished('@a/b', '0.2.0', ok)).toBe(false);
		expect(await isPublished('@a/b', '0.1.0', missing)).toBe(false);
	});

	test('queries the registry with NPM_TOKEN as a bearer when set', async () => {
		const seen: unknown[] = [];
		const spy = (async (_url: string, init?: RequestInit) => {
			seen.push(new Headers(init?.headers).get('authorization'));
			return Response.json({ versions: {} });
		}) as unknown as typeof fetch;
		const before = process.env.NPM_TOKEN;
		const beforeRead = process.env.NPM_SOFTISTX_READ_TOKEN;
		try {
			delete process.env.NPM_SOFTISTX_READ_TOKEN;
			process.env.NPM_TOKEN = 't0k';
			await isPublished('@a/b', '0.1.0', spy);
			delete process.env.NPM_TOKEN;
			await isPublished('@a/b', '0.1.0', spy);
		} finally {
			if (before === undefined) delete process.env.NPM_TOKEN;
			else process.env.NPM_TOKEN = before;
			if (beforeRead === undefined) delete process.env.NPM_SOFTISTX_READ_TOKEN;
			else process.env.NPM_SOFTISTX_READ_TOKEN = beforeRead;
		}
		expect(seen).toEqual(['Bearer t0k', null]);
	});

	test('refuses pending changesets, and a 0.0.0 package', () => {
		const versioned = [{ name: 'a', version: '1.2.0' }];
		expect(releaseBlockers(['README.md', 'config.json'], versioned)).toEqual(
			[],
		);
		expect(releaseBlockers(['README.md', 'fix-it.md'], versioned)[0]).toContain(
			'fix-it.md',
		);
		expect(
			releaseBlockers(['README.md'], [{ name: 'b', version: '0.0.0' }]),
		).toEqual(['b is still 0.0.0: version it before publishing']);
	});

	test('treats a staged version as already published, nothing else', () => {
		expect(
			isAlreadyPublishedError(
				'npm error code E409\nnpm error 409 Conflict - PUT https://registry.npmjs.org/@softistx%2fgraxia - Cannot publish over previously staged version "0.2.0".',
			),
		).toBe(true);
		expect(
			isAlreadyPublishedError('npm error code E403\nnpm error 403 Forbidden'),
		).toBe(false);
		expect(
			isAlreadyPublishedError(
				'npm error code E403\nnpm error 403 403 Forbidden - PUT https://registry.npmjs.org/@softistx%2fgraxia-redis - You cannot publish over the previously published versions: 0.2.2.',
			),
		).toBe(true);
		expect(
			isAlreadyPublishedError(
				'npm error code E403\nnpm error 403 403 Forbidden - PUT https://registry.npmjs.org/@softistx%2fgraxia-redis - You do not have permission to publish "@softistx/graxia-redis". Are you logged in as the correct user?',
			),
		).toBe(false);
		expect(isAlreadyPublishedError('npm error code E409\nconflict')).toBe(
			false,
		);
	});
});
