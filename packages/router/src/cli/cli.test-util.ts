import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PRODUCTS, USERS } from '../subgraphs.test-util';

export const BIN = join(import.meta.dir, 'bin.ts');

const SERVICES = {
	users: { url: 'http://users.local/graphql', sdl: USERS },
	products: { url: 'http://products.local/graphql', sdl: PRODUCTS },
};

/** A config file's text: the named subgraphs (with their SDL), and more keys. */
export function configText(
	names: readonly (keyof typeof SERVICES)[],
	more: object = {},
): string {
	const subgraphs = Object.fromEntries(
		names.map((name) => [name, SERVICES[name]]),
	);
	return `export default ${JSON.stringify({ subgraphs, ...more })};\n`;
}

export interface Dir {
	readonly path: string;
	write(name: string, text: string): Promise<string>;
	remove(): Promise<void>;
}

/** A temporary working directory for a CLI run. */
export async function tempDir(): Promise<Dir> {
	const path = await mkdtemp(join(tmpdir(), 'graxia-router-'));
	return {
		path,
		write: async (name, text) => {
			const file = join(path, name);
			await writeFile(file, text);
			return file;
		},
		remove: () => rm(path, { recursive: true, force: true }),
	};
}

export interface Ran {
	readonly code: number;
	readonly stdout: string;
	readonly stderr: string;
}

/** Runs the bin in `cwd` and waits for it. */
export async function run(cwd: string, ...args: string[]): Promise<Ran> {
	const child = Bun.spawn(['bun', BIN, ...args], {
		cwd,
		stdout: 'pipe',
		stderr: 'pipe',
	});
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	return { code, stdout, stderr };
}

export interface Started {
	readonly child: ReturnType<typeof Bun.spawn>;
	/** The url the router printed, once it listens. */
	readonly url: string;
}

/** Spawns `graxia-router start` and waits for its "listening on" line. */
export async function start(
	cwd: string,
	config: string,
	env: Record<string, string> = {},
): Promise<Started> {
	const child = Bun.spawn(['bun', BIN, 'start', '--config', config], {
		cwd,
		stdout: 'pipe',
		stderr: 'pipe',
		env: { ...process.env, ...env },
	});
	const reader = (child.stdout as ReadableStream<Uint8Array>).getReader();
	let seen = '';
	while (!seen.includes('\n')) {
		const { value, done } = await reader.read();
		if (done) break;
		seen += new TextDecoder().decode(value);
	}
	reader.releaseLock();
	return { child, url: /listening on (\S+)/.exec(seen)?.[1] ?? '' };
}

/** Polls `/readyz` until it answers 200; its last status. */
export async function untilReady(url: string): Promise<number> {
	let status = 0;
	for (let at = 0; at < 100 && status !== 200; at++) {
		status = (await fetch(`${url}readyz`)).status;
		if (status !== 200) await Bun.sleep(50);
	}
	return status;
}
