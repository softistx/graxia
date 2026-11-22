import { join } from 'node:path';
import { $ } from 'bun';
import type { Pkg } from './packages';

/** Imports every declared subpath from the install; false if one fails. */
export async function subpathsLoad(
	workdir: string,
	packages: readonly Pkg[],
): Promise<boolean> {
	const subpaths = packages.flatMap((p) => p.subpaths);
	console.log(`Importing ${subpaths.length} declared subpaths…\n`);
	const probe = subpaths
		.map(
			(s) =>
				`try { const m = await import(${JSON.stringify(s)});` +
				` console.log("  ok      ${s.padEnd(40)}" + Object.keys(m).length + " exports"); }` +
				` catch (e) { failed++; console.log("  FAIL    ${s.padEnd(40)}" + e.message.split("\\n")[0]); }`,
		)
		.join('\n');
	await Bun.write(
		join(workdir, 'probe.mjs'),
		`let failed = 0;\n${probe}\nprocess.exit(failed);\n`,
	);

	const result = await $`bun run probe.mjs`.cwd(workdir).nothrow();
	if (result.exitCode !== 0) {
		console.error(
			`\n${result.exitCode} subpath(s) failed to load from the built artifact.\n` +
				'A build exiting 0 is not evidence the artifact loads. See AGENTS.md.',
		);
		return false;
	}
	console.log(`\nAll ${subpaths.length} subpaths load.`);
	return true;
}

/** Every bin with the package that declares it, so `--version` can be compared with that package's version. */
function binsOf(packages: readonly Pkg[]): { bin: string; version: string }[] {
	return packages.flatMap((p) =>
		p.bins.map((bin) => ({ bin, version: p.version })),
	);
}

/** The first line of the installed bin: the file `node_modules/.bin` links to. */
async function shebangOf(workdir: string, bin: string): Promise<string> {
	const text = await Bun.file(join(workdir, 'node_modules/.bin', bin)).text();
	return text.split('\n', 1)[0] ?? '';
}

/**
 * Runs every declared bin from `node_modules/.bin` with `--help` and
 * `--version`, which proves the link, the `#!` line and the mode together,
 * and that the version it prints is the package's; false if one fails.
 */
export async function binsRun(
	workdir: string,
	packages: readonly Pkg[],
): Promise<boolean> {
	const bins = binsOf(packages);
	if (bins.length === 0) return true;
	console.log(
		`\nRunning ${bins.length} declared bin(s) with --help and --version…\n`,
	);
	let broken = 0;
	for (const { bin, version } of bins) {
		const help = await $`./node_modules/.bin/${bin} --help`
			.cwd(workdir)
			.quiet()
			.nothrow();
		const ran = await $`./node_modules/.bin/${bin} --version`
			.cwd(workdir)
			.quiet()
			.nothrow();
		const printed = ran.stdout.toString().trim();
		const shebang = await shebangOf(workdir, bin).catch(() => '');
		const problem =
			help.exitCode !== 0
				? help.stderr.toString().split('\n')[0]
				: ran.exitCode !== 0
					? ran.stderr.toString().split('\n')[0]
					: printed !== version
						? `--version printed "${printed}", the package is ${version}`
						: shebang.startsWith('#!')
							? ''
							: 'the installed bin has no #! line';
		if (problem) broken++;
		console.log(
			`  ${problem ? 'FAIL' : 'ok  '}    ${bin.padEnd(40)}${problem}`,
		);
	}
	if (broken > 0) {
		console.error(
			`\n${broken} bin(s) failed to run from node_modules/.bin. A missing #!\n` +
				"line, a non-executable file or a --version that is not the package's is the usual cause; build.ts checks the first two.",
		);
		return false;
	}
	console.log(`\nAll ${bins.length} bin(s) run.`);
	return true;
}
