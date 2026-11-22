import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { USERS } from '../subgraphs.test-util';
import {
	BIN,
	type Dir,
	run,
	start,
	tempDir,
	untilReady,
} from './cli.test-util';

let dir: Dir;
const SUBGRAPH = join(import.meta.dir, 'dev-subgraph.test-util.ts');

async function freePort(): Promise<number> {
	const probe = Bun.serve({ port: 0, fetch: () => new Response() });
	const port = probe.port as number;
	await probe.stop(true);
	return port;
}

const alive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

beforeAll(async () => {
	dir = await tempDir();
	await dir.write('users.graphql', USERS);
});
afterAll(() => dir.remove());

function devConfig(url: string, dev: object): string {
	return `export default ${JSON.stringify({
		subgraphs: { users: { url } },
		server: { port: 0, hostname: '127.0.0.1' },
		dev: { sdl: { users: join(dir.path, 'users.graphql') }, ...dev },
	})};\n`;
}

/** Spawns `dev`, collects its stdout, and waits for its "listening on" line. */
async function startDev(config: string) {
	const child = Bun.spawn(['bun', BIN, 'dev', '--config', config], {
		cwd: dir.path,
		stdout: 'pipe',
		stderr: 'pipe',
	});
	const output = { text: '' };
	const done = (async () => {
		const decoder = new TextDecoder();
		for await (const chunk of child.stdout as ReadableStream<Uint8Array>)
			output.text += decoder.decode(chunk);
	})();
	const deadline = Date.now() + 30_000;
	while (!/listening on (\S+)/.test(output.text) && Date.now() < deadline)
		await Bun.sleep(50);
	return {
		child,
		output,
		done,
		url: /listening on (\S+)/.exec(output.text)?.[1] ?? '',
	};
}

describe('dev', () => {
	test('spawns a command subgraph, serves, and SIGTERM kills it with no orphan', async () => {
		const port = await freePort();
		const pidfile = join(dir.path, 'subgraph.pid');
		await dir.write(
			'dev-cmd.mjs',
			devConfig(`http://127.0.0.1:${port}/graphql`, {
				commands: {
					users: {
						cmd: ['bun', SUBGRAPH],
						env: { PIDFILE: pidfile },
						readyTimeoutMs: 20_000,
					},
				},
			}),
		);
		const { child, url } = await startDev('dev-cmd.mjs');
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
		const { child, url } = await startDev('dev-loopback.mjs');
		expect(url).toStartWith('http://127.0.0.1:');
		child.kill('SIGTERM');
		expect(await child.exited).toBe(0);
	}, 60_000);

	test('prefixes the subgraph output with its name', async () => {
		const port = await freePort();
		await dir.write(
			'dev-prefix.mjs',
			devConfig(`http://127.0.0.1:${port}/graphql`, {
				commands: {
					users: {
						cmd: ['bun', SUBGRAPH],
						env: { PIDFILE: join(dir.path, 'prefix.pid') },
					},
				},
			}),
		);
		const { child, output, done } = await startDev('dev-prefix.mjs');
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
			devConfig('http://127.0.0.1:1/graphql', dev),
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
			devConfig(`http://127.0.0.1:${port}/graphql`, {
				commands: { users: { cmd: ['bun', '-e', 'process.exit(3)'] } },
			}),
		);
		const ran = await run(dir.path, 'dev', '--config', 'dev-exit.mjs');
		expect(ran.code).toBe(1);
		expect(ran.stderr).toContain('Fix:');
	}, 60_000);
});

/** The pid a fixture subgraph wrote, once it has. */
async function pidOf(file: string): Promise<number> {
	for (let at = 0; at < 200; at++) {
		const text = await readFile(file, 'utf8').catch(() => '');
		if (text !== '') return Number(text);
		await Bun.sleep(50);
	}
	throw new Error(`no pid in ${file}`);
}

async function gone(pid: number): Promise<boolean> {
	for (let at = 0; at < 100 && alive(pid); at++) await Bun.sleep(50);
	return !alive(pid);
}

function stuck(env: Record<string, string>, pidfile: string, port: number) {
	return devConfig(`http://127.0.0.1:${port}/graphql`, {
		commands: {
			users: {
				cmd: ['bun', SUBGRAPH],
				env: { PIDFILE: pidfile, ...env },
				readyTimeoutMs: 30_000,
			},
		},
	});
}

async function spawnDev(config: string) {
	const child = Bun.spawn(['bun', BIN, 'dev', '--config', config], {
		cwd: dir.path,
		stdout: 'pipe',
		stderr: 'pipe',
	});
	return child;
}

describe('dev signals', () => {
	test('a signal during startup unwinds, then exits 0 saying stopped', async () => {
		const pidfile = join(dir.path, 'startup.pid');
		await dir.write(
			'dev-s1.mjs',
			stuck({ NOSERVE: '1' }, pidfile, await freePort()),
		);
		const child = await spawnDev('dev-s1.mjs');
		const pid = await pidOf(pidfile);
		child.kill('SIGTERM');
		expect(await child.exited).toBe(0);
		expect(await new Response(child.stderr).text()).toContain(
			'graxia-router stopped',
		);
		expect(alive(pid)).toBe(false);
	}, 60_000);

	test('a second signal during startup kills a child that ignores SIGTERM', async () => {
		const pidfile = join(dir.path, 'force-startup.pid');
		await dir.write(
			'dev-s2.mjs',
			stuck({ NOSERVE: '1', IGNORE_TERM: '1' }, pidfile, await freePort()),
		);
		const child = await spawnDev('dev-s2.mjs');
		const pid = await pidOf(pidfile);
		child.kill('SIGTERM');
		await Bun.sleep(300);
		child.kill('SIGTERM');
		expect(await child.exited).toBe(1);
		expect(await gone(pid)).toBe(true);
	}, 60_000);

	test('a second signal during the stop kills a child that ignores SIGTERM', async () => {
		const pidfile = join(dir.path, 'force-stop.pid');
		await dir.write(
			'dev-s3.mjs',
			stuck({ IGNORE_TERM: '1' }, pidfile, await freePort()),
		);
		const { child, url } = await startDev('dev-s3.mjs');
		expect(url).toStartWith('http://127.0.0.1:');
		const pid = await pidOf(pidfile);
		child.kill('SIGTERM');
		await Bun.sleep(300);
		child.kill('SIGTERM');
		expect(await child.exited).toBe(1);
		expect(await gone(pid)).toBe(true);
	}, 60_000);

	test('a second command that fails kills the first', async () => {
		const pidfile = join(dir.path, 'first.pid');
		const port = await freePort();
		await dir.write(
			'dev-s4.mjs',
			`export default ${JSON.stringify({
				subgraphs: {
					users: { url: `http://127.0.0.1:${port}/graphql` },
					products: { url: `http://127.0.0.1:${await freePort()}/graphql` },
				},
				server: { port: 0, hostname: '127.0.0.1' },
				dev: {
					commands: {
						users: { cmd: ['bun', SUBGRAPH], env: { PIDFILE: pidfile } },
						products: {
							cmd: ['bun', '-e', 'setTimeout(() => process.exit(3), 1500)'],
						},
					},
				},
			})};\n`,
		);
		const child = await spawnDev('dev-s4.mjs');
		const pid = await pidOf(pidfile);
		expect(await child.exited).toBe(1);
		expect(await gone(pid)).toBe(true);
	}, 60_000);
});

describe('start', () => {
	test('serves no dev event stream, even with a dev block', async () => {
		await dir.write(
			'start-dev.mjs',
			`export default ${JSON.stringify({
				subgraphs: { users: { url: 'http://u.local/graphql', sdl: USERS } },
				server: { port: 0, hostname: '127.0.0.1' },
				dev: { events: '/__graxia/dev/events' },
			})};\n`,
		);
		const { child, url } = await start(dir.path, 'start-dev.mjs');
		expect(await untilReady(url)).toBe(200);
		expect((await fetch(`${url}__graxia/dev/events`)).status).toBe(404);
		child.kill('SIGTERM');
		expect(await child.exited).toBe(0);
	});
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
		const { child, url } = await startDev(name);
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
