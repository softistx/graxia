import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { USERS } from '../subgraphs.test-util';
import { type Dir, tempDir } from './cli.test-util';
import {
	alive,
	devConfig,
	freePort,
	gone,
	pidOf,
	SUBGRAPH,
	spawnDev,
	startDev,
} from './dev-cli.test-util';

let dir: Dir;

beforeAll(async () => {
	dir = await tempDir();
	await dir.write('users.graphql', USERS);
});
afterAll(() => dir.remove());

function stuck(env: Record<string, string>, pidfile: string, port: number) {
	return devConfig(dir, `http://127.0.0.1:${port}/graphql`, {
		commands: {
			users: {
				cmd: ['bun', SUBGRAPH],
				env: { PIDFILE: pidfile, ...env },
				readyTimeoutMs: 30_000,
			},
		},
	});
}

describe('dev signals', () => {
	test('a signal during startup unwinds, then exits 0 saying stopped', async () => {
		const pidfile = join(dir.path, 'startup.pid');
		await dir.write(
			'dev-s1.mjs',
			stuck({ NOSERVE: '1' }, pidfile, await freePort()),
		);
		const child = await spawnDev(dir, 'dev-s1.mjs');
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
		const child = await spawnDev(dir, 'dev-s2.mjs');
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
		const { child, url } = await startDev(dir, 'dev-s3.mjs');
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
		const child = await spawnDev(dir, 'dev-s4.mjs');
		const pid = await pidOf(pidfile);
		expect(await child.exited).toBe(1);
		expect(await gone(pid)).toBe(true);
	}, 60_000);
});
