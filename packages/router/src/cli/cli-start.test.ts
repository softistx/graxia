import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { USERS } from '../subgraphs.test-util';
import {
	configText,
	type Dir,
	start,
	tempDir,
	untilReady,
} from './cli.test-util';

let dir: Dir;
beforeAll(async () => {
	dir = await tempDir();
	await dir.write(
		'start.mjs',
		configText(['users'], { server: { hostname: '127.0.0.1' } }),
	);
	await dir.write(
		'start-port.mjs',
		configText(['users'], { server: { port: 0, hostname: '127.0.0.1' } }),
	);
	// A users subgraph on a port nothing listens on: the call fails at once, with no DNS lookup.
	const down = (more: object) =>
		`export default ${JSON.stringify({
			subgraphs: { users: { url: 'http://127.0.0.1:1/graphql', sdl: USERS } },
			server: { port: 0, hostname: '127.0.0.1' },
			...more,
		})};\n`;
	await dir.write('down-masked.mjs', down({}));
	await dir.write('unmasked.mjs', down({ maskErrors: false }));
	await dir.write(
		'no-file.mjs',
		`export default { supergraph: { file: './absent.graphql', watch: false }, server: { port: 0, hostname: '127.0.0.1' } };\n`,
	);
});
afterAll(() => dir.remove());

async function stderrOf(child: { stderr: unknown }): Promise<string> {
	return new Response(child.stderr as ReadableStream).text();
}

describe('start', () => {
	test.each(['SIGTERM', 'SIGINT'] as const)(
		'serves with its probes, then %s drains and exits 0',
		async (signal) => {
			const { child, url } = await start(dir.path, 'start-port.mjs');
			expect(url).toStartWith('http://127.0.0.1:');
			expect((await fetch(`${url}healthz`)).status).toBe(200);
			expect(await untilReady(url)).toBe(200);
			child.kill(signal);
			expect(await child.exited).toBe(0);
			const stderr = await stderrOf(child);
			expect(stderr).toContain(`${signal} received: draining`);
			expect(stderr).toContain('graxia-router stopped');
		},
	);

	test('PORT gives the port when the config has none', async () => {
		const { child, url } = await start(dir.path, 'start.mjs', { PORT: '0' });
		expect(url).toStartWith('http://127.0.0.1:');
		child.kill('SIGTERM');
		expect(await child.exited).toBe(0);
	});

	test.each(['abc', '-1', '70000', '40.5'])(
		'an invalid PORT %p exits 2 before listening',
		async (port) => {
			const { child, url } = await start(dir.path, 'start.mjs', { PORT: port });
			expect(url).toBe('');
			expect(await child.exited).toBe(2);
			expect(await stderrOf(child)).toContain(
				`PORT must be a whole number from 0 to 65535, got "${port}"`,
			);
		},
	);

	test('a supergraph that never loads exits 1 after disposing, with its message', async () => {
		const { child } = await start(dir.path, 'no-file.mjs');
		expect(await child.exited).toBe(1);
		expect(await stderrOf(child)).toContain('absent.graphql');
	});

	test('a second signal exits 1 at once and says so', async () => {
		const { child } = await start(dir.path, 'start-port.mjs');
		child.kill('SIGTERM');
		await Bun.sleep(200); // a signal sent while another is pending would merge with it
		child.kill('SIGTERM');
		// the health drain delay (1 s by default) keeps the first signal draining
		expect(await child.exited).toBe(1);
		expect(await stderrOf(child)).toContain(
			'second signal: exiting without draining',
		);
	});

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

	describe('subgraph errors', () => {
		/** The `extensions` of the error a failed call to the (unreachable) `users` subgraph answers. */
		async function failure(config: string) {
			const { child, url } = await start(dir.path, config, {
				NODE_ENV: 'development',
			});
			try {
				expect(await untilReady(url)).toBe(200);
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

		test('are masked by default, whatever NODE_ENV says', async () => {
			const error = await failure('down-masked.mjs');
			expect(error?.message).toBe('Unexpected error.');
			expect(error?.extensions['subgraph']).toBeUndefined();
		});

		test('are exposed when the config says maskErrors: false', async () => {
			const error = await failure('unmasked.mjs');
			expect(error?.extensions['code']).toBe('SUBGRAPH_UNAVAILABLE');
			expect(error?.extensions['subgraph']).toBe('users');
		});
	});
});
