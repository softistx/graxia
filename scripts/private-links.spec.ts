import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
	describeProblem,
	filesToCheck,
	privateLinkProblems,
	privateLinks,
} from './private-links';

function fixture(files: Record<string, string>): string {
	const root = mkdtempSync(join(tmpdir(), 'private-links-'));
	for (const [name, text] of Object.entries(files)) {
		mkdirSync(dirname(join(root, name)), { recursive: true });
		writeFileSync(join(root, name), text);
	}
	return root;
}

const manifest = JSON.stringify({ files: ['dist', 'docs', 'README.md'] });
const clean = {
	'packages/a/package.json': manifest,
	'packages/a/README.md': '# a\n\nSee [guide](./docs/guide/g.md).\n',
	'packages/a/docs/guide/g.md':
		'See `node_modules/@softistx/graxia-b/docs/x.md` and graxia#225.\n',
	'llms.txt': '- [README](node_modules/@softistx/graxia/README.md)\n',
	'plugins/graxia/skills/s/SKILL.md': 'Read the docs.\n',
};

describe('privateLinks', () => {
	test('names the line of each link to the repository, raw or not', () => {
		const text = [
			'fine',
			'[a](https://github.com/softistx/graxia/blob/develop/x.md)',
			'https://raw.githubusercontent.com/softistx/graxia/develop/y.md',
			'[other](https://github.com/softistx/other)',
		].join('\n');
		expect(privateLinks('f.md', text).map((p) => p.line)).toEqual([2, 3]);
	});

	test('the message names the file and line and says what to use', () => {
		const [problem] = privateLinks(
			'docs/g.md',
			'\n[x](https://github.com/softistx/graxia/issues/1)',
		);
		const message = describeProblem(problem as NonNullable<typeof problem>);
		expect(message).toStartWith('docs/g.md:2:');
		expect(message).toContain('node_modules/@softistx/<pkg>/docs/');
	});
});

describe('privateLinkProblems', () => {
	test('passes on a tree whose shipped files hold no such link', () => {
		const root = fixture(clean);
		try {
			expect(privateLinkProblems(root)).toEqual([]);
		} finally {
			rmSync(root, { recursive: true });
		}
	});

	test('fails on a shipped page, llms.txt, the plugin and a changeset', () => {
		const bad = '[x](https://github.com/softistx/graxia/blob/develop/a.md)\n';
		const root = fixture({
			...clean,
			'packages/a/docs/guide/g.md': bad,
			'llms.txt': bad,
			'plugins/graxia/skills/s/SKILL.md': bad,
			'.changeset/c.md': bad,
		});
		try {
			expect(
				privateLinkProblems(root)
					.map((p) => p.file)
					.sort(),
			).toEqual([
				'.changeset/c.md',
				'llms.txt',
				'packages/a/docs/guide/g.md',
				'plugins/graxia/skills/s/SKILL.md',
			]);
		} finally {
			rmSync(root, { recursive: true });
		}
	});

	test('exempts CHANGELOG.md, package.json and files outside `files`', () => {
		const bad = 'https://github.com/softistx/graxia/issues/1\n';
		const root = fixture({
			...clean,
			'packages/a/CHANGELOG.md': bad,
			'packages/a/package.json': JSON.stringify({
				files: ['docs'],
				bugs: { url: 'https://github.com/softistx/graxia/issues' },
			}),
			'packages/a/src/notes.md': bad,
		});
		try {
			expect(privateLinkProblems(root)).toEqual([]);
		} finally {
			rmSync(root, { recursive: true });
		}
	});
});

describe('the repository', () => {
	test('reads the shipped files, and none links to the private repository', () => {
		expect(filesToCheck().length).toBeGreaterThan(20);
		expect(privateLinkProblems().map(describeProblem)).toEqual([]);
	});
});
