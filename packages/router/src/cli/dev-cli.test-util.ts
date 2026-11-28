import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BIN, type Dir } from './cli.test-util';

/** The fixture subgraph process (`dev-subgraph.test-util.ts`) that the dev specs spawn as a command. */
export const SUBGRAPH = join(import.meta.dir, 'dev-subgraph.test-util.ts');

export async function freePort(): Promise<number> {
	const probe = Bun.serve({ port: 0, fetch: () => new Response() });
	const port = probe.port as number;
	await probe.stop(true);
	return port;
}

export const alive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

/** A config file's text for `dev`: the `users` subgraph at `url`, and `dev` merged with its SDL file. */
export function devConfig(dir: Dir, url: string, dev: object): string {
	return `export default ${JSON.stringify({
		subgraphs: { users: { url } },
		server: { port: 0, hostname: '127.0.0.1' },
		dev: { sdl: { users: join(dir.path, 'users.graphql') }, ...dev },
	})};\n`;
}

/** Spawns `dev` on a config file, with its stdout and stderr piped. */
export function spawnDev(dir: Dir, config: string) {
	return Bun.spawn(['bun', BIN, 'dev', '--config', config], {
		cwd: dir.path,
		stdout: 'pipe',
		stderr: 'pipe',
	});
}

/** Spawns `dev`, collects its stdout, and waits for its "listening on" line. */
export async function startDev(dir: Dir, config: string) {
	const child = spawnDev(dir, config);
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

/** The pid a fixture subgraph wrote, once it has. */
export async function pidOf(file: string): Promise<number> {
	for (let at = 0; at < 200; at++) {
		const text = await readFile(file, 'utf8').catch(() => '');
		if (text !== '') return Number(text);
		await Bun.sleep(50);
	}
	throw new Error(`no pid in ${file}`);
}

export async function gone(pid: number): Promise<boolean> {
	for (let at = 0; at < 100 && alive(pid); at++) await Bun.sleep(50);
	return !alive(pid);
}
