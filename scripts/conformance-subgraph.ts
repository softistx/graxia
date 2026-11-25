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
 * The script serves the fixture on `http://127.0.0.1:4001/graphql` (`PORT`
 * changes the port), then runs `fedtest pm2 --endpoint ... --failOnRequired`
 * from a temporary directory, where the suite writes its `results.md`.
 * `fedtest` comes from npm through `npx` and is no dependency of this
 * repository: it brings Jest, PM2 and Apollo Rover, which downloads Apollo
 * Router and Apollo's composition (Elastic License 2.0) to run the suite's
 * supergraph on ports 4000, 4002, 4003 and 8088. No Docker. It needs Node 24
 * or later and npm 11.6 or later, and `rover` runs only once the licence is
 * accepted, hence `APOLLO_ELV2_LICENSE=accept`: the script never sets it.
 *
 * The pin (`UPSTREAM_SUITE`) fixes the suite, and by default the composition
 * (2.15.1) and the router (2.16.1) it runs. What floats is its npm
 * dependencies (Rover, PM2, Jest), which resolve at install time, so two
 * runs can differ in those.
 *
 * PM2 runs with `PM2_HOME` inside the temporary directory: the suite flushes
 * and kills its PM2 daemon, and this keeps it away from the one of the user.
 * The run is stopped after ten minutes. At the end, on a timeout and on
 * SIGINT or SIGTERM, that daemon is killed and the directory removed.
 *
 * Exit code: fedtest's, so 1 when a required case fails (`_service`, a single
 * `@key`, `@link`). `ftv1` (federated tracing) is expected to fail: graxia
 * does not support it, and it is not required.
 */
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { $ } from 'bun';
import {
	UPSTREAM_PORTS,
	UPSTREAM_SUITE,
} from '../packages/federation/src/compat/upstream';

/** The oldest Node major the suite's `engines` accepts. */
export const MIN_NODE_MAJOR = 24;

export const DEFAULT_PORT = 4001;

/** How long the official run may take, the first download of Apollo Router included. */
export const RUN_TIMEOUT_MS = 10 * 60_000;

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

/** The port of the fixture: `PORT`, or 4001. Never one the suite's own supergraph takes. */
export function portOf(env: Record<string, string | undefined>): number {
	const port = Number(env.PORT ?? DEFAULT_PORT);
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		throw new Error(
			`conformance:subgraph: PORT must be a port number (got "${env.PORT}").`,
		);
	}
	if (UPSTREAM_PORTS.includes(port)) {
		throw new Error(
			`conformance:subgraph: PORT ${port} is taken by the suite's own supergraph (${UPSTREAM_PORTS.join(', ')}). Pick another one.`,
		);
	}
	return port;
}

/** The environment of the suite: the caller's, with PM2 kept inside the run's directory. */
export function suiteEnv(
	env: Record<string, string | undefined>,
	cwd: string,
): Record<string, string | undefined> & { PM2_HOME: string } {
	// Short on purpose: macOS limits a socket path to 104 characters.
	return { ...env, PM2_HOME: join(cwd, 'p') };
}

/** The `npx` arguments that kill the suite's PM2 daemon (the one of its `PM2_HOME`). */
export function pm2KillArgs(): string[] {
	return ['--yes', '--package', UPSTREAM_SUITE, 'pm2', 'kill'];
}

async function nodeVersion(): Promise<string | null> {
	const result = await $`node --version`.nothrow().quiet();
	return result.exitCode === 0 ? result.stdout.toString().trim() : null;
}

/** Kills the PM2 daemon the suite started in `cwd`, when it started one. */
async function killPm2(cwd: string): Promise<void> {
	const env = suiteEnv(process.env, cwd);
	if (!existsSync(env.PM2_HOME)) return;
	const kill = Bun.spawn(['npx', ...pm2KillArgs()], {
		cwd,
		env,
		stdio: ['ignore', 'ignore', 'inherit'],
		timeout: 60_000,
	});
	await kill.exited;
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
	const port = portOf(process.env);
	// Loaded here, not at the top: the fixture needs the built packages, and
	// the spec of this script must not.
	const { createProductsSubgraph } = await import(
		'../packages/federation/src/compat/subgraph'
	);
	const subgraph = createProductsSubgraph();
	const server = subgraph.serve({ port, hostname: '127.0.0.1' });
	const endpoint = `http://127.0.0.1:${server.port}/graphql`;
	console.log(`products fixture subgraph on ${endpoint}`);
	if (serveOnly) {
		await new Promise(() => {});
	}
	const cwd = await mkdtemp(join(tmpdir(), 'gx-conf-'));
	let suite: Bun.Subprocess | undefined;
	let cleaning: Promise<void> | undefined;
	const cleanup = (): Promise<void> => {
		cleaning ??= (async () => {
			suite?.kill();
			try {
				await killPm2(cwd);
			} finally {
				await subgraph.dispose();
				await rm(cwd, { recursive: true, force: true });
			}
		})();
		return cleaning;
	};
	for (const [signal, code] of [
		['SIGINT', 130],
		['SIGTERM', 143],
	] as const) {
		process.once(signal, () => {
			void cleanup().finally(() => process.exit(code));
		});
	}
	try {
		suite = Bun.spawn(['npx', ...fedtestArgs(endpoint, extra)], {
			cwd,
			env: suiteEnv(process.env, cwd),
			stdio: ['ignore', 'inherit', 'inherit'],
			timeout: RUN_TIMEOUT_MS,
		});
		const exitCode = await suite.exited;
		const report = Bun.file(join(cwd, 'results.md'));
		if (await report.exists()) console.log(await report.text());
		if (suite.signalCode) {
			// A signal handler already cleaning up stopped it: nothing to say.
			if (!cleaning) {
				console.error(
					`conformance:subgraph: fedtest was stopped by ${suite.signalCode} (the run is limited to ${RUN_TIMEOUT_MS / 60_000} minutes).`,
				);
			}
			return 1;
		}
		return exitCode;
	} finally {
		await cleanup();
	}
}

if (import.meta.main) {
	process.exit(await main(process.argv.slice(2)));
}
