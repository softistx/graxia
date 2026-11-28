/**
 * Bundles the GraphiQL client (`src/client/main.tsx`) and the Apollo Sandbox bootstrap (`src/client/sandbox.ts`) into `dist/assets/`:
 * hashed script and style, gzip variants and `manifest.json`. Nothing is
 * fetched at run time: the page loads only these files, so a strict CSP holds.
 * Runs after `build.ts`, which prunes what it did not write from `dist/`.
 */

import { realpathSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { stripLocalFontRules } from './font-rules';

const out = 'dist/assets';
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

/**
 * Monaco's three workers (editor, JSON, GraphQL). GraphiQL 6 starts them from
 * its `setup-workers/*` helpers through bundler-specific syntax that Bun cannot
 * turn into worker bundles, so each one is a bundle of its own, resolved from
 * the Monaco copy `@graphiql/react` depends on: one copy of Monaco, never two.
 * `package.json` is not in a dependency's `exports` list for every package, so
 * the lookups go through the real path of `graphiql` and `@graphiql/react`.
 */
function resolveWorkers(): Record<'editor' | 'json' | 'graphql', string> {
	try {
		const graphiqlDir = dirname(
			realpathSync(Bun.resolveSync('graphiql/package.json', process.cwd())),
		);
		const reactDir = dirname(
			realpathSync(
				Bun.resolveSync('@graphiql/react/package.json', graphiqlDir),
			),
		);
		const at = (specifier: string) => Bun.resolveSync(specifier, reactDir);
		return {
			editor: at('monaco-editor/editor/editor.worker.js'),
			json: at('monaco-editor/languages/features/json/json.worker.js'),
			graphql: at('monaco-graphql/esm/graphql.worker.js'),
		};
	} catch (error) {
		console.error(
			`graphiql assets: cannot resolve the Monaco workers through @graphiql/react: ${error instanceof Error ? error.message : String(error)}`,
		);
		process.exit(1);
	}
}
const workerEntries = resolveWorkers();

const workers = {} as Record<'editor' | 'json' | 'graphql', string>;
for (const [label, entry] of Object.entries(workerEntries) as [
	keyof typeof workers,
	string,
][]) {
	const built = await Bun.build({
		entrypoints: [entry],
		outdir: out,
		target: 'browser',
		format: 'esm',
		minify: true,
		splitting: false,
		sourcemap: 'none',
		naming: `worker-${label}-[hash].[ext]`,
		define: { 'process.env.NODE_ENV': '"production"' },
	});
	const output = built.outputs[0];
	if (!built.success || built.outputs.length !== 1 || !output) {
		for (const log of built.logs) console.error(log);
		console.error(`graphiql assets: the ${label} worker did not build`);
		process.exit(1);
	}
	workers[label] = basename(output.path);
}

// Monaco's codicon font is referenced by a relative `url()` in the CSS, which the
// page's `?graphiql-asset=` scheme cannot resolve: it is inlined as a data URL
// (`font-src data:`). Bun's `dataurl` loader works at run time but is missing
// from its `Loader` type.
const result = await Bun.build({
	entrypoints: ['src/client/main.tsx', 'src/client/sandbox.ts'],
	loader: { '.ttf': 'dataurl' as Bun.Loader },
	outdir: out,
	target: 'browser',
	format: 'esm',
	minify: true,
	splitting: false,
	sourcemap: 'none',
	naming: '[name]-[hash].[ext]',
	define: { 'process.env.NODE_ENV': '"production"' },
});
if (!result.success) {
	for (const log of result.logs) console.error(log);
	process.exit(1);
}

/**
 * Monaco's codicon.css reaches the bundle twice: the `dataurl` loader inlines
 * the font in one `@font-face`, but the second copy keeps `src: url(<absolute
 * path of the .ttf on the build machine>)`, which leaks the path and 404s at
 * run time (Bun's CSS bundler ignores `loader` for a `url()` it reaches by
 * `@import`; root cause not found). The two rules are the same font, so the
 * rule without a `data:` source is dropped (see `font-rules.ts`); anything else
 * non-`data:` fails the build. The CSS file's hash is computed before this strip,
 * which is deterministic, so the name stays stable.
 */
async function dropLocalFontRules(path: string): Promise<void> {
	const css = await Bun.file(path).text();
	try {
		const kept = stripLocalFontRules(css);
		if (kept !== css) await Bun.write(path, kept);
	} catch (error) {
		console.error(`graphiql assets: ${path}: ${(error as Error).message}`);
		process.exit(1);
	}
}

const files: Record<string, { type: 'script' | 'style'; size: number }> = {};
let script = '';
let sandbox = '';
let style = '';
for (const name of await readdir(out)) {
	const type = name.endsWith('.js')
		? 'script'
		: name.endsWith('.css')
			? 'style'
			: undefined;
	if (type === undefined) {
		console.error(`graphiql assets: unexpected output ${name}`);
		process.exit(1);
	}
	if (type === 'style') await dropLocalFontRules(join(out, name));
	const bytes = new Uint8Array(await Bun.file(join(out, name)).arrayBuffer());
	await Bun.write(join(out, `${name}.gz`), Bun.gzipSync(bytes));
	files[name] = { type, size: bytes.byteLength };
	if (type === 'script' && name.startsWith('worker-')) continue;
	if (type === 'script' && name.startsWith('sandbox-')) sandbox = name;
	else if (type === 'script') script = name;
	else style = name;
}
if (script === '' || style === '' || sandbox === '') {
	console.error(
		'graphiql assets: the bundle needs the GraphiQL script and style and the Sandbox script',
	);
	process.exit(1);
}
await Bun.write(
	join(out, 'manifest.json'),
	`${JSON.stringify({ script, style, sandbox, workers, files }, null, '\t')}\n`,
);
const gzipTotal = Object.keys(files).reduce(
	(sum, name) => sum + Bun.file(join(out, `${name}.gz`)).size,
	0,
);
const total = Object.values(files).reduce((sum, f) => sum + f.size, 0);
console.log(
	`@softistx/graxia-graphiql: ${script} + ${style} + ${sandbox} + 3 workers, ${(total / 1e6).toFixed(2)} MB raw, ${(gzipTotal / 1e6).toFixed(2)} MB gzip`,
);
