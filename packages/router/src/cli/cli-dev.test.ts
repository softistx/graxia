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
