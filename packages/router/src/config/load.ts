import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { GraxiaConfigError } from '@softistx/graxia';
import type { RouterConfig } from './define';
import { parseRouterConfig } from './schema';

/** The file names looked for in the working directory, in this order. */
export const CONFIG_FILES = [
	'graxia-router.config.ts',
	'graxia-router.config.js',
	'graxia-router.config.mjs',
] as const;

/** Where the config file is: the path given, or the first of {@link CONFIG_FILES} in `cwd`. */
export function findConfig(
	path: string | undefined,
	cwd: string = process.cwd(),
): string {
	if (path !== undefined) {
		const file = resolve(cwd, path);
		if (existsSync(file)) return file;
		throw new GraxiaConfigError(
			`router config: the file ${file} does not exist. Pass the path of your config with --config, or create graxia-router.config.ts.`,
		);
	}
	for (const name of CONFIG_FILES) {
		const file = resolve(cwd, name);
		if (existsSync(file)) return file;
	}
	throw new GraxiaConfigError(
		`router config: no ${CONFIG_FILES.join(', ')} in ${cwd}. Create graxia-router.config.ts with export default defineRouterConfig({ ... }), or pass --config <path>.`,
	);
}

/**
 * Finds, imports and checks the config of `graxia-router`: the file of the
 * `path` given, else `graxia-router.config.ts`, `.js` or `.mjs` in the
 * working directory. Its default export is validated against the schema.
 * Throws a `GraxiaConfigError` naming each refused key by its path.
 */
export async function loadRouterConfig(path?: string): Promise<RouterConfig> {
	const file = findConfig(path);
	let loaded: { default?: unknown };
	try {
		loaded = (await import(pathToFileURL(file).href)) as { default?: unknown };
	} catch (cause) {
		const reason = cause instanceof Error ? cause.message : String(cause);
		throw new GraxiaConfigError(
			`router config: ${file} could not be imported: ${reason}`,
			{ cause },
		);
	}
	if (loaded.default === undefined)
		throw new GraxiaConfigError(
			`router config: ${file} has no default export. Write export default defineRouterConfig({ ... }).`,
		);
	return parseRouterConfig(loaded.default) as RouterConfig;
}
