import { describe, expect, test } from 'bun:test';
import { readdirSync } from 'node:fs';
import { bundledAssets } from './assets';
import { browser, host } from './fixtures.test-util';
import { createGraphiQL } from './graphiql';
import { createApolloSandbox } from './sandbox';

const dir = new URL('../dist/assets/', import.meta.url);
const built = await Bun.file(new URL('manifest.json', dir)).exists();

// Needs `bun run build` first (the repository's green bar builds before it tests).
describe.skipIf(!built)('built bundle', () => {
	const app = host(createGraphiQL({ enabled: true }, bundledAssets(dir)));

	test('the page, its script and its style are served from dist/assets', async () => {
		const page = await app.fetch(browser());
		expect(page.status).toBe(200);
		const html = await page.text();
		for (const [pattern, type] of [
			[/src="(\?graphiql-asset=[^"]+)"/, 'text/javascript'],
			[/href="(\?graphiql-asset=[^"]+)"/, 'text/css'],
		] as const) {
			const href = pattern.exec(html)?.[1] ?? '';
			const asset = await app.fetch(
				new Request(`http://localhost/graphql${href}`),
			);
			expect(asset.status).toBe(200);
			expect(asset.headers.get('content-type')).toContain(type);
		}
	});

	test('the Sandbox page serves its bootstrap from dist/assets', async () => {
		const sandbox = host(
			createApolloSandbox({ enabled: true }, bundledAssets(dir)),
		);
		const html = await (await sandbox.fetch(browser())).text();
		const href = /src="(\?apollo-sandbox-asset=[^"]+)"/.exec(html)?.[1] ?? '';
		const asset = await sandbox.fetch(
			new Request(`http://localhost/graphql${href}`),
		);
		expect(asset.status).toBe(200);
		expect(asset.headers.get('content-type')).toContain('text/javascript');
	});

	test('the three Monaco workers are served as JavaScript', async () => {
		const html = await (await app.fetch(browser())).text();
		const config = /data-config="([^"]*)"/.exec(html)?.[1] ?? '';
		const { workers } = JSON.parse(config.replace(/&quot;/g, '"')) as {
			workers: Record<'editor' | 'json' | 'graphql', string>;
		};
		for (const name of [workers.editor, workers.json, workers.graphql]) {
			const asset = await app.fetch(
				new Request(`http://localhost/graphql?graphiql-asset=${name}`),
			);
			expect(asset.status).toBe(200);
			expect(asset.headers.get('content-type')).toContain('text/javascript');
			expect((await asset.arrayBuffer()).byteLength).toBeGreaterThan(1000);
		}
	});

	test('dist/assets holds only scripts, styles, their gzip and the manifest', () => {
		for (const name of readdirSync(dir))
			expect(name).toMatch(/\.(js|css)(\.gz)?$|^manifest\.json$/);
	});

	test('the built CSS loads nothing but data URLs', async () => {
		const manifest = await bundledAssets(dir).manifest();
		const css = await Bun.file(new URL(manifest.style, dir)).text();
		// Only `data:` sources (quoted SVG ones included) and in-document `#id` references.
		expect(css.match(/url\((?!["']?data:|["']?#)[^)]{0,80}/g) ?? []).toEqual(
			[],
		);
	});

	// The measured build (2.58 MB gzip in total) plus about 10 %.
	test('the gzipped bundle stays under its budget', () => {
		const total = readdirSync(dir)
			.filter((name) => name.endsWith('.gz'))
			.reduce((sum, name) => sum + Bun.file(new URL(name, dir)).size, 0);
		expect(total).toBeLessThan(2_850_000);
	});

	test('no loaded external URL in the bundle', async () => {
		const loads = [
			/\bsrc=["']?https?:/,
			/url\(\s*["']?https?:/,
			/import\(\s*["']https?:/,
			/\bfetch\(\s*["']https?:/,
			/@import\s+(?:url\()?["']?https?:/,
			/\bhref=["']?https?:/,
		];
		for (const name of readdirSync(dir)) {
			if (!/\.(js|css)$/.test(name)) continue;
			const text = await Bun.file(new URL(name, dir)).text();
			for (const pattern of loads)
				expect(`${name} ${pattern}: ${pattern.test(text)}`).toContain(
					': false',
				);
		}
	});
});
