import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { USERS } from '../subgraphs.test-util';
import { type Dir, run, tempDir } from './cli.test-util';
import {
	alive,
	devConfig,
	freePort,
	SUBGRAPH,
	startDev,
} from './dev-cli.test-util';

let dir: Dir;

beforeAll(async () => {
	dir = await tempDir();
	await dir.write('users.graphql', USERS);
});
afterAll(() => dir.remove());

describe('dev', () => {
	test('spawns a command subgraph, serves, and SIGTERM kills it with no orphan', async () => {
		const port = await freePort();
		const pidfile = join(dir.path, 'subgraph.pid');
		await dir.write(
			'dev-cmd.mjs',
			devConfig(dir, `http://127.0.0.1:${port}/graphql`, {
				commands: {
					users: {
						cmd: ['bun', SUBGRAPH],
						env: { PIDFILE: pidfile },
						readyTimeoutMs: 20_000,
					},
				},
			}),
		);
		const { child, url } = await startDev(dir, 'dev-cmd.mjs');
		expect(url).toStartWith('http://127.0.0.1:');
		const pid = Number(await readFile(pidfile, 'utf8'));
		expect(alive(pid)).toBe(true);
		child.kill('SIGTERM');
		expect(await child.exited).toBe(0);
		for (let at = 0; at < 100 && alive(pid); at++) await Bun.sleep(50);
		expect(alive(pid)).toBe(false);
	}, 60_000);

	test('listens on loopback when the config gives no hostname', async () => {
		const port = await freePort();
		await dir.write(
			'dev-loopback.mjs',
			`export default ${JSON.stringify({
				subgraphs: { users: { url: `http://127.0.0.1:${port}/graphql` } },
				server: { port: 0 },
				dev: {
					sdl: { users: join(dir.path, 'users.graphql') },
					commands: {
						users: {
							cmd: ['bun', SUBGRAPH],
							env: { PIDFILE: join(dir.path, 'loopback.pid') },
						},
					},
				},
			})};\n`,
		);
		const { child, url } = await startDev(dir, 'dev-loopback.mjs');
		expect(url).toStartWith('http://127.0.0.1:');
		child.kill('SIGTERM');
		expect(await child.exited).toBe(0);
	}, 60_000);

	test('prefixes the subgraph output with its name', async () => {
		const port = await freePort();
		await dir.write(
			'dev-prefix.mjs',
			devConfig(dir, `http://127.0.0.1:${port}/graphql`, {
				commands: {
					users: {
						cmd: ['bun', SUBGRAPH],
						env: { PIDFILE: join(dir.path, 'prefix.pid') },
					},
				},
			}),
		);
		const { child, output, done } = await startDev(dir, 'dev-prefix.mjs');
		child.kill('SIGINT');
		await child.exited;
		await done;
		expect(output.text).toContain('[users] subgraph up');
	}, 60_000);

	test.each([
		['an unknown key', { debounce: 5 }, /dev has no key "debounce"/],
		['a negative debounce', { debounceMs: -1 }, /dev\.debounceMs/],
		['an events path without a slash', { events: 'events' }, /dev\.events/],
		[
			'an events path equal to the endpoint',
			{ events: '/graphql' },
			/dev\.events.*\/graphql/s,
		],
		[
			'an events path equal to the live probe',
			{ events: '/healthz' },
			/dev\.events.*\/healthz/s,
		],
		[
			'an events path equal to the ready probe',
			{ events: '/readyz' },
			/dev\.events.*\/readyz/s,
		],
		[
			'a command for an unknown subgraph',
			{ commands: { nope: { cmd: ['x'] } } },
			/dev\.commands\.nope/,
		],
	])('%s exits 2 naming the key', async (_name, dev, message) => {
		await dir.write(
			'dev-bad.mjs',
			devConfig(dir, 'http://127.0.0.1:1/graphql', dev),
		);
		const ran = await run(dir.path, 'dev', '--config', 'dev-bad.mjs');
		expect(ran.code).toBe(2);
		expect(ran.stderr).toMatch(message);
	});

	test('a config without subgraphs exits 2', async () => {
		await dir.write(
			'dev-none.mjs',
			`export default { supergraph: 'type Query { a: Int }' };\n`,
		);
		const ran = await run(dir.path, 'dev', '--config', 'dev-none.mjs');
		expect(ran.code).toBe(2);
		expect(ran.stderr).toContain('dev needs the subgraphs option');
	});

	test('a command that exits before it answers exits 1 with a fix', async () => {
		const port = await freePort();
		await dir.write(
			'dev-exit.mjs',
			devConfig(dir, `http://127.0.0.1:${port}/graphql`, {
				commands: { users: { cmd: ['bun', '-e', 'process.exit(3)'] } },
			}),
		);
		const ran = await run(dir.path, 'dev', '--config', 'dev-exit.mjs');
		expect(ran.code).toBe(1);
		expect(ran.stderr).toContain('Fix:');
	}, 60_000);
});

describe('dev subgraph errors', () => {
	/** The first error a failed call to the unreachable `users` subgraph answers under `dev`. */
	async function failure(name: string, more: object) {
		await dir.write(
			name,
			`export default ${JSON.stringify({
				subgraphs: { users: { url: 'http://127.0.0.1:1/graphql' } },
				server: { port: 0, hostname: '127.0.0.1' },
				dev: { sdl: { users: join(dir.path, 'users.graphql') } },
				...more,
			})};\n`,
		);
		const { child, url } = await startDev(dir, name);
		try {
			const response = await fetch(`${url}graphql`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ query: '{ me { name } }' }),
			});
			const body = (await response.json()) as {
				errors: { message: string; extensions: Record<string, unknown> }[];
			};
			return body.errors[0];
		} finally {
			child.kill('SIGTERM');
			await child.exited;
		}
	}

	test('are unmasked by default', async () => {
		const error = await failure('dev-down.mjs', {});
		expect(error?.extensions['code']).toBe('SUBGRAPH_UNAVAILABLE');
	}, 60_000);

	test('are masked when the config says maskErrors: true', async () => {
		const error = await failure('dev-down-masked.mjs', { maskErrors: true });
		expect(error?.message).toBe('Unexpected error.');
		expect(error?.extensions['subgraph']).toBeUndefined();
	}, 60_000);
});
