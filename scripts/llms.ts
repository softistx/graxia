#!/usr/bin/env bun
/**
 * `bun run llms` writes `llms.txt` and `llms-full.txt` at the repository root,
 * after the llms.txt convention (llmstxt.org), from the root README's opening
 * and each published package's pages (README, guides, troubleshooting; never
 * the roadmap). `--check` exits 1 when a committed file is stale.
 * `llms.spec.ts` also fails then.
 *
 * `renderLlms` and `renderFull` are pure: they take what `readLlms` collects.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	describe,
	firstParagraph,
	publishedPackages,
	ROOT,
} from './package-docs';

/**
 * Where a page sits in a consumer's install. The repository is private, so no
 * link points at a host; readers have the package installed.
 */
export const packagePath = (name: string, path: string): string =>
	`node_modules/${name}/${path}`;
export const FILES = ['llms.txt', 'llms-full.txt'] as const;
export const FIX = 'run `bun run llms`';

export type LlmsPage = {
	/** Path inside the package, e.g. `docs/guide/http.md`. */
	path: string;
	title: string;
	text: string;
};
export type LlmsPackage = { name: string; pages: LlmsPage[] };
export type LlmsInput = { summary: string; packages: LlmsPackage[] };

/** `llms.txt`: the title, the summary, one link list per package. */
export function renderLlms({ summary, packages }: LlmsInput): string {
	return [
		'# graxia',
		'',
		`> ${summary}`,
		'',
		...packages.flatMap((pkg) => [
			`## ${pkg.name}`,
			'',
			...pkg.pages.map((page) => {
				const about = describe(firstParagraph(page.text));
				const label = /(^|\/)README\.md$/.test(page.path)
					? 'README'
					: page.title;
				return `- [${label}](${packagePath(pkg.name, page.path)})${about ? `: ${about}` : ''}`;
			}),
			'',
		]),
	].join('\n');
}

const FULL_INTRO =
	'Every page of the graxia packages in full. Relative links inside a page are relative to the source path printed above it, which is where the page sits in an installed package.';

/** `llms-full.txt`: every page in full under its own separator. */
export function renderFull({ packages }: LlmsInput): string {
	return `${FULL_INTRO}\n\n${packages
		.flatMap((pkg) =>
			pkg.pages.map((page) =>
				[
					`# ${pkg.name} — ${page.title}`,
					'',
					`Source: ${packagePath(pkg.name, page.path)}`,
					'',
					page.text.trim(),
					'',
				].join('\n'),
			),
		)
		.join('\n')}`;
}

/** The README's opening: its first two paragraphs, as one. */
export function summaryOf(readme: string): string {
	const body = readme.replace(/^# .*\n/, '');
	return firstParagraph(
		body.split(/\n\s*\n/).find((b) => firstParagraph(b)) ?? '',
	);
}

export function readLlms(root = ROOT): LlmsInput {
	return {
		summary: summaryOf(readFileSync(join(root, 'README.md'), 'utf8')),
		packages: publishedPackages(root).map(({ manifest, pages }) => ({
			name: manifest.name,
			pages: pages.map((page) => ({
				path: page.file,
				title: page.title,
				text: page.text,
			})),
		})),
	};
}

export const buildLlms = (
	root = ROOT,
): Record<(typeof FILES)[number], string> => {
	const input = readLlms(root);
	return { 'llms.txt': renderLlms(input), 'llms-full.txt': renderFull(input) };
};

if (import.meta.main) {
	const built = buildLlms();
	const stale = FILES.filter(
		(file) =>
			(existsSync(join(ROOT, file))
				? readFileSync(join(ROOT, file), 'utf8')
				: '') !== built[file],
	);
	if (process.argv.includes('--check')) {
		if (stale.length > 0) {
			console.error(`${stale.join(' and ')} stale: ${FIX}`);
			process.exit(1);
		}
		console.log(`${FILES.join(' and ')} are current`);
	} else {
		for (const file of FILES) writeFileSync(join(ROOT, file), built[file]);
		console.log(`wrote ${FILES.join(' and ')}`);
	}
}
