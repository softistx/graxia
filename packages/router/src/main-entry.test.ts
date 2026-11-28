import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const MAIN = resolve(import.meta.dir, '../dist/index.js');
const CONFIG = resolve(import.meta.dir, '../dist/config/index.js');

const STATIC_IMPORT =
	/(?:^|[\n;])\s*(?:import|export)\s[^'"`]*?from\s*["']([^"']+)["']|(?:^|[\n;])\s*import\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)/g;

/** The bare packages a built entry loads at import time: its static import graph, relative files followed. */
/**
 * Only the router's own `dist` is walked: a bare package is recorded, not entered,
 * so a dependency that loads zod itself is out of this check's reach.
 */
function packagesLoadedBy(entry: string): Set<string> {
	if (!existsSync(entry)) {
		throw new Error(`${entry} is missing: run bun run build first.`);
	}
	const seen = new Set<string>();
	const packages = new Set<string>();
	const queue = [entry];
	for (let file = queue.pop(); file; file = queue.pop()) {
		if (seen.has(file)) continue;
		seen.add(file);
		const source = readFileSync(file, 'utf8');
		for (const match of source.matchAll(STATIC_IMPORT)) {
			const specifier = match[1] ?? match[2] ?? match[3] ?? '';
			if (specifier.startsWith('.')) {
				const target = resolve(dirname(file), specifier);
				if (existsSync(target)) queue.push(target);
			} else if (
				!specifier.startsWith('node:') &&
				!specifier.startsWith('bun')
			) {
				packages.add(
					specifier
						.split('/')
						.slice(0, specifier.startsWith('@') ? 2 : 1)
						.join('/'),
				);
			}
		}
	}
	return packages;
}

test('the main entry loads no zod', () => {
	const packages = packagesLoadedBy(MAIN);
	expect(packages.has('@softistx/graxia')).toBe(true);
	expect(packages.has('zod')).toBe(false);
});

test('the config subpath loads zod, so the check above can fail', () => {
	expect(packagesLoadedBy(CONFIG).has('zod')).toBe(true);
});
