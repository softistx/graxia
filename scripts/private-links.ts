#!/usr/bin/env bun
/**
 * The repository is private, so a link to it 404s for every reader of a
 * shipped file. This check scans what a reader sees outside the repository
 * (each package's shipped Markdown, `llms*.txt`, the plugin and the pending
 * changesets, whose text reaches the CHANGELOGs) and refuses a link to
 * `github.com/softistx/graxia` or `raw.githubusercontent.com/softistx/graxia`.
 *
 * `CHANGELOG.md` (history written by changesets) and `package.json`
 * (`repository`, `bugs`, `homepage`) are exempt.
 *
 * `bun run links` runs it; `private-links.spec.ts` runs it on the tree.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ROOT } from './package-docs';

export const PRIVATE_LINK =
	/(?:github\.com|raw\.githubusercontent\.com)\/softistx\/graxia\b/;

export const FIX =
	'use a relative link inside one package, `node_modules/@softistx/<pkg>/docs/...` across packages, plain text such as "graxia#225" for an issue or a pull request, and an inline snippet for `examples/` or `src/`';

export type LinkProblem = { file: string; line: number; text: string };

/** The lines of a text that name the private repository. */
export function privateLinks(file: string, text: string): LinkProblem[] {
	return text
		.split('\n')
		.flatMap((line, index) =>
			PRIVATE_LINK.test(line)
				? [{ file, line: index + 1, text: line.trim().slice(0, 120) }]
				: [],
		);
}

export const describeProblem = (p: LinkProblem): string =>
	`${p.file}:${p.line}: link to the private repository (${p.text}). Instead, ${FIX}.`;

const isShipped = (name: string): boolean =>
	/\.(md|txt)$/.test(name) && name !== 'CHANGELOG.md';

function walk(dir: string, out: string[] = []): string[] {
	if (!existsSync(dir)) return out;
	for (const entry of readdirSync(dir).sort()) {
		if (entry === 'node_modules' || entry === 'dist') continue;
		const path = join(dir, entry);
		if (statSync(path).isDirectory()) walk(path, out);
		else if (isShipped(entry)) out.push(path);
	}
	return out;
}

/** What `files` ships of a package, narrowed to its text pages. */
export function shippedFiles(root: string, folder: string): string[] {
	const dir = join(root, 'packages', folder);
	const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
	return ((manifest.files ?? []) as string[]).flatMap((entry) => {
		const path = join(dir, entry);
		if (!existsSync(path)) return [];
		return statSync(path).isDirectory()
			? walk(path)
			: isShipped(entry)
				? [path]
				: [];
	});
}

/** Every file the check reads, as absolute paths. */
export function filesToCheck(root = ROOT): string[] {
	const packages = existsSync(join(root, 'packages'))
		? readdirSync(join(root, 'packages')).sort()
		: [];
	return [
		...packages.flatMap((folder) => shippedFiles(root, folder)),
		...['llms.txt', 'llms-full.txt']
			.map((name) => join(root, name))
			.filter((path) => existsSync(path)),
		...walk(join(root, 'plugins', 'graxia')),
		...walk(join(root, '.changeset')),
	];
}

export function privateLinkProblems(root = ROOT): LinkProblem[] {
	return filesToCheck(root).flatMap((path) =>
		privateLinks(relative(root, path), readFileSync(path, 'utf8')),
	);
}

if (import.meta.main) {
	const problems = privateLinkProblems();
	for (const problem of problems) console.error(describeProblem(problem));
	if (problems.length > 0) process.exit(1);
	console.log('no shipped file links to the private repository');
}
