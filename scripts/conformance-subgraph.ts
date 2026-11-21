#!/usr/bin/env bun
/**
 * Runs Apollo's official subgraph compatibility suite against graxia's
 * `products` fixture subgraph (`packages/federation/src/compat`). The specs
 * beside the fixture are the port that runs in the PR bar; this is the
 * original, for the daily full pass: it is not in the bar and no workflow
 * runs it.
 *
 *   bun run build && APOLLO_ELV2_LICENSE=accept bun run conformance:subgraph
 *   bun run conformance:subgraph --serve     # the fixture alone, on :4001
 *   bun run conformance:subgraph -- --debug  # what follows `--` goes to fedtest
 *
 * The script serves the fixture on `http://localhost:4001/graphql` (`PORT`
 * changes the port), then runs `fedtest pm2 --endpoint ... --failOnRequired`
 * from a temporary directory, where the suite writes its `results.md`.
 * `fedtest` comes from npm through `npx`, pinned to the version the port
 * mirrors, and is no dependency of this repository: it brings Jest, PM2 and
 * Apollo Rover, which downloads Apollo Router and Apollo's composition
 * (Elastic License 2.0) to run the suite's supergraph on ports 4000, 4002,
 * 4003 and 8088. No Docker. It needs Node 24 or later, and `rover` runs only
 * once the licence is accepted, hence `APOLLO_ELV2_LICENSE=accept`.
 *
 * Exit code: fedtest's, so 1 when a required case fails (`_service`, a single
 * `@key`, `@link`). `ftv1` (federated tracing) is expected to fail: graxia
 * does not support it, and it is not required.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { $ } from 'bun';
import {
	createProductsSubgraph,
	UPSTREAM_SUITE,
} from '../packages/federation/src/compat/subgraph';

/** The oldest Node major the suite's `engines` accepts. */
export const MIN_NODE_MAJOR = 24;

export const DEFAULT_PORT = 4001;

/** What stops the official run before it starts, each with its fix. Empty when it can start. */
export function preflight(
	env: Record<string, string | undefined>,
	nodeVersion: string | null,
): string[] {
	const problems: string[] = [];
	const major = Number(/^v?(\d+)\./.exec(nodeVersion ?? '')?.[1]);
	if (!(major >= MIN_NODE_MAJOR)) {
		problems.push(
			`conformance:subgraph needs Node ${MIN_NODE_MAJOR} or later on the PATH to run fedtest (found ${nodeVersion ?? 'none'}). Install it, then run the script again.`,
		);
	}
	if (env.APOLLO_ELV2_LICENSE !== 'accept') {
		problems.push(
			'conformance:subgraph runs Apollo Rover, which downloads Apollo Router and composition under the Elastic License 2.0 and needs it accepted first. Read https://go.apollo.dev/elv2, then run it with APOLLO_ELV2_LICENSE=accept.',
		);
	}
	return problems;
}

/** The `npx` arguments of the official run against `endpoint`; `extra` goes to fedtest as is. */
export function fedtestArgs(
	endpoint: string,
	extra: readonly string[] = [],
): string[] {
	return [
		'--yes',
		'--package',
		UPSTREAM_SUITE,
		'fedtest',
		'pm2',
		'--endpoint',
		endpoint,
		'--failOnRequired',
		...extra,
	];
}

/** The port of the fixture: `PORT`, or 4001, the one the suite's own tooling assumes. */
export function portOf(env: Record<string, string | undefined>): number {
	const port = Number(env.PORT ?? DEFAULT_PORT);
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		throw new Error(
			`conformance:subgraph: PORT must be a port number (got "${env.PORT}").`,
		);
	}
	return port;
}

async function nodeVersion(): Promise<string | null> {
	const result = await $`node --version`.nothrow().quiet();
	return result.exitCode === 0 ? result.stdout.toString().trim() : null;
}

async function main(argv: readonly string[]): Promise<number> {
	const separator = argv.indexOf('--');
	const own = separator === -1 ? argv : argv.slice(0, separator);
	const extra = separator === -1 ? [] : argv.slice(separator + 1);
	const serveOnly = own.includes('--serve');
	if (!serveOnly) {
		const problems = preflight(process.env, await nodeVersion());
		if (problems.length > 0) {
			for (const problem of problems) console.error(problem);
			return 1;
		}
	}
	const subgraph = createProductsSubgraph();
	const server = subgraph.serve({ port: portOf(process.env) });
	const endpoint = `http://localhost:${server.port}/graphql`;
	console.log(`products fixture subgraph on ${endpoint}`);
	if (serveOnly) {
		await new Promise(() => {});
	}
	const cwd = await mkdtemp(join(tmpdir(), 'graxia-conformance-'));
	try {
		const result = await $`npx ${fedtestArgs(endpoint, extra)}`
			.cwd(cwd)
			.nothrow();
		const report = Bun.file(join(cwd, 'results.md'));
		if (await report.exists()) console.log(await report.text());
		return result.exitCode;
	} finally {
		await subgraph.dispose();
		await rm(cwd, { recursive: true, force: true });
	}
}

if (import.meta.main) {
	process.exit(await main(process.argv.slice(2)));
}
