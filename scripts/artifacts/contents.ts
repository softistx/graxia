import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { $ } from 'bun';
import type { Tarball } from './tarball';

/** A file of a tarball, its path without the `package/` prefix. */
export type PackedFile = { path: string; text: string };

const REPO_URL = 'github.com/softistx/graxia';
const EXEMPT_FIELDS = ['repository', 'bugs', 'homepage'] as const;

/** `package.json` without the fields that may name the repository. */
function strippedManifest(text: string): string {
	try {
		const manifest = JSON.parse(text) as Record<string, unknown>;
		for (const field of EXEMPT_FIELDS) delete manifest[field];
		return JSON.stringify(manifest);
	} catch {
		return text;
	}
}

/**
 * A `workspace:` spec: a string value that starts with it (`"workspace:^"`,
 * `"workspace:"`, `"workspace:>=0.1.0"`, `"workspace:packages/core"`). A bundled
 * editor holds a `workspace:{…}` object key, which is not one.
 */
const WORKSPACE_SPEC = /["'`]workspace:/;

/** A path of the build machine in a built file: `/Users/…`, `/home/…`, `C:\Users\…`. */
const LOCAL_PATH =
	/\/Users\/|\/home\/[a-z_][\w-]*\/|\b[A-Za-z]:\\(?:Users|Documents and Settings)\\/;

/**
 * What no file of a tarball may hold, whatever its kind: a `workspace:`
 * range (a bundled manifest left one in a built file once) and a link to the
 * private repository. `CHANGELOG.md` may name the repository, and
 * `package.json` in its `repository`, `bugs` and `homepage` fields.
 */
export function contentProblems(
	name: string,
	files: readonly PackedFile[],
): string[] {
	const problems: string[] = [];
	for (const { path, text } of files) {
		const scanned = path === 'package.json' ? strippedManifest(text) : text;
		if (WORKSPACE_SPEC.test(scanned)) {
			problems.push(`${name}: ${path} holds "workspace:"`);
		}
		// A compressed or binary file holds no readable path, only chance matches.
		if (
			!/\.(?:gz|wasm|ttf|woff2?|png|ico)$/.test(path) &&
			LOCAL_PATH.test(scanned)
		) {
			problems.push(`${name}: ${path} holds a local absolute path`);
		}
		if (path !== 'CHANGELOG.md' && scanned.includes(REPO_URL)) {
			problems.push(`${name}: ${path} holds "${REPO_URL}"`);
		}
	}
	return problems;
}

/** Unpacks one tarball and checks every file it holds; empty without a `.tgz`. */
export async function tarballContentProblems(
	tarball: Tarball,
): Promise<string[]> {
	if (!tarball.tgz) return [];
	const dir = await mkdtemp(join(tmpdir(), 'graxia-contents-'));
	try {
		await $`tar -xzf ${tarball.tgz} -C ${dir}`.quiet();
		const files: PackedFile[] = [];
		for (const entry of tarball.entries) {
			if (entry.endsWith('/')) continue;
			const path = entry.replace(/^package\//, '');
			const file = Bun.file(join(dir, entry));
			files.push({ path, text: await file.text() });
		}
		return contentProblems(String(tarball.manifest.name), files);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}
