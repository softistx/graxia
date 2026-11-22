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
