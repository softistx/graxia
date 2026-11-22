import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GraxiaConfigError } from '@softistx/graxia';
import { findConfig, loadRouterConfig } from './load';

let dir: string;
beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), 'graxia-config-'));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

const SOURCE = 'export default { supergraph: "type Query { a: Int }" };\n';

describe('findConfig', () => {
	test('prefers .ts, then .js, then .mjs', async () => {
		await writeFile(join(dir, 'graxia-router.config.mjs'), SOURCE);
		expect(findConfig(undefined, dir)).toEndWith('graxia-router.config.mjs');
		await writeFile(join(dir, 'graxia-router.config.js'), SOURCE);
		expect(findConfig(undefined, dir)).toEndWith('graxia-router.config.js');
		await writeFile(join(dir, 'graxia-router.config.ts'), SOURCE);
		expect(findConfig(undefined, dir)).toEndWith('graxia-router.config.ts');
	});

	test('a path given wins and must exist', () => {
		expect(findConfig('graxia-router.config.mjs', dir)).toEndWith('.mjs');
		expect(() => findConfig('nope.ts', dir)).toThrow(/does not exist/);
	});
});

describe('loadRouterConfig', () => {
	test('imports and validates the default export', async () => {
		const file = join(dir, 'ok.mjs');
		await writeFile(file, SOURCE);
		expect(await loadRouterConfig(file)).toEqual({
			supergraph: 'type Query { a: Int }',
		});
	});

	test('names a file without a default export', async () => {
		const file = join(dir, 'none.mjs');
		await writeFile(file, 'export const a = 1;\n');
		await expect(loadRouterConfig(file)).rejects.toThrow(/no default export/);
	});

	test('names a file that cannot be imported', async () => {
		const file = join(dir, 'bad.mjs');
		await writeFile(file, 'export default {;\n');
		await expect(loadRouterConfig(file)).rejects.toBeInstanceOf(
			GraxiaConfigError,
		);
	});

	test('refuses an invalid config with its key path', async () => {
		const file = join(dir, 'invalid.mjs');
		await writeFile(file, 'export default { supergraph: 3 };\n');
		await expect(loadRouterConfig(file)).rejects.toThrow(
			/router config: supergraph/,
		);
	});

	test.each([
		[
			'maxBytes: 0',
			'{ url: "https://x.example.com/s", maxBytes: 0 }',
			'supergraph.maxBytes',
		],
		[
			"allowInsecure: 'yes'",
			'{ url: "https://x.example.com/s", allowInsecure: "yes" }',
			'supergraph.allowInsecure',
		],
	])('refuses %s with its key path', async (_name, source, key) => {
		const file = join(dir, `url-${key}.mjs`);
		await writeFile(file, `export default { supergraph: ${source} };\n`);
		await expect(loadRouterConfig(file)).rejects.toThrow(
			new RegExp(`router config: ${key.replace('.', '\\.')}`),
		);
	});
});
