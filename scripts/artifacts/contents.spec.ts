import { describe, expect, test } from 'bun:test';
import { contentProblems } from './contents';

describe('contentProblems', () => {
	test('passes a clean package', () => {
		expect(
			contentProblems('x', [
				{ path: 'dist/index.js', text: 'export const v = "0.1.0";' },
				{
					path: 'package.json',
					text: JSON.stringify({
						name: 'x',
						repository: { url: 'git+https://github.com/softistx/graxia.git' },
						bugs: { url: 'https://github.com/softistx/graxia/issues' },
						homepage: 'https://github.com/softistx/graxia#readme',
					}),
				},
				{
					path: 'CHANGELOG.md',
					text: 'see https://github.com/softistx/graxia/pull/1',
				},
			]),
		).toEqual([]);
	});

	test('refuses a workspace range in any file', () => {
		expect(
			contentProblems('x', [
				{
					path: 'dist/cli/bin.js',
					text: '{"dependencies":{"a":"workspace:^"}}',
				},
			]),
		).toEqual(['x: dist/cli/bin.js holds "workspace:"']);
	});

	test('accepts a workspace object key in a bundle', () => {
		expect(
			contentProblems('x', [
				{ path: 'dist/assets/main.js', text: 'a={workspace:{contents:1}}' },
			]),
		).toEqual([]);
	});

	test('refuses the repository url outside the exempt places', () => {
		expect(
			contentProblems('x', [
				{ path: 'dist/cli/bin.js', text: 'https://github.com/softistx/graxia' },
				{ path: 'README.md', text: 'github.com/softistx/graxia/issues/2' },
				{
					path: 'package.json',
					text: JSON.stringify({ description: 'github.com/softistx/graxia' }),
				},
			]),
		).toEqual([
			'x: dist/cli/bin.js holds "github.com/softistx/graxia"',
			'x: README.md holds "github.com/softistx/graxia"',
			'x: package.json holds "github.com/softistx/graxia"',
		]);
	});

	test('refuses a workspace range left in package.json', () => {
		expect(
			contentProblems('x', [
				{
					path: 'package.json',
					text: JSON.stringify({ dependencies: { a: 'workspace:^' } }),
				},
			]),
		).toEqual(['x: package.json holds "workspace:"']);
	});
});
