import { afterAll, describe, expect, test } from 'bun:test';
import { serve } from '@graphql-hive/federation-gateway-audit';
import manifest from '../../package.json';
import { createRouter } from '../create-router';
import { PlanFailedError } from '../errors';
import {
	type AuditOutcome,
	EXPECTED_FAILURE_COUNT,
	EXPECTED_FAILURES,
} from './expected-failures';

/** One case of a suite, as its `/tests` endpoint lists it. */
interface AuditCase {
	query: string;
	expected: { data?: unknown; errors?: boolean };
}

/** A case the router answered differently from what the audit expects. */
interface Failure {
	index: number;
	query: string;
	expected: AuditOutcome;
	received: AuditOutcome;
	errors: unknown;
}

interface SuiteResult {
	total: number;
	failures: Failure[];
}

const SIGNALS = ['exit', 'SIGINT', 'SIGTERM'] as const;
type Listener = (...args: unknown[]) => void;

function processListeners(): Listener[][] {
	return SIGNALS.map((name) => process.listeners(name) as Listener[]);
}

/** A port nothing listens on: the audit's `serve` takes a number, never 0. */
async function freePort(): Promise<number> {
	const probe = Bun.serve({ port: 0, fetch: () => new Response() });
	const port = probe.port as number;
	await probe.stop(true);
	return port;
}

/** Starts the audit; another process can take the port between the probe and `serve`, so it retries. */
async function startAudit(): Promise<{ port: number; close: VoidFunction }> {
	let last: unknown;
	for (let attempt = 0; attempt < 3; attempt += 1) {
		const port = await freePort();
		try {
			return { port, close: (await serve(port)).close };
		} catch (error) {
			last = error;
		}
	}
	throw last;
}

async function get(url: string): Promise<Response> {
	const response = await fetch(url, {
		headers: { accept: 'application/json' },
	});
	if (response.status !== 200)
		throw new Error(`${url} answered ${response.status}`);
	return response;
}

// The audit's subgraphs answer differently with PUNISH_FOR_POOR_PLANS=1, which
// its `env.ts` reads from the environment and from a `.env` file of the working
// directory. Neither overrides a variable that is already set, so the spec sets
// it: the score never depends on the machine.
process.env['PUNISH_FOR_POOR_PLANS'] = '0';

// The audit serves every suite from one server: its supergraph, its cases and
// its subgraphs, whose urls in the supergraph point back at the same origin.
const listenersBefore = processListeners();
const audit = await startAudit();
const origin = `http://localhost:${audit.port}`;
const SUITES = (await (await get(`${origin}/ids`)).json()) as string[];

afterAll(async () => {
	// `serve` logs "Server closed" and leaves three process listeners behind.
	const log = console.log;
	console.log = () => {};
	try {
		await audit.close();
	} finally {
		console.log = log;
	}
	for (const [at, name] of SIGNALS.entries())
		for (const listener of process.listeners(name) as Listener[])
			if (!listenersBefore[at]?.includes(listener))
				process.removeListener(name, listener);
});

/** The audit's own comparison, from its runner (`src/test.ts`). */
function outcomes(
	expected: AuditCase['expected'],
	body: { data?: unknown; errors?: unknown[] },
): { expected: AuditOutcome; received: AuditOutcome } {
	const errorsOptional = typeof expected.errors !== 'boolean';
	return {
		expected: {
			data: expected.data ?? null,
			errors: errorsOptional ? null : (expected.errors ?? false),
		},
		received: {
			data: body.data ?? null,
			errors: errorsOptional ? null : (body.errors?.length ?? 0) > 0,
		},
	};
}

/** Runs every case of one suite through a router over its supergraph. */
async function runSuite(id: string): Promise<SuiteResult> {
	const supergraph = await (await get(`${origin}/${id}/supergraph`)).text();
	const cases = (await (
		await get(`${origin}/${id}/tests`)
	).json()) as AuditCase[];
	const router = createRouter({ supergraph, onUnexpected: false });
	const failures: Failure[] = [];
	try {
		for (const [index, { query, expected }] of cases.entries()) {
			const response = await router.fetch(
				new Request('http://router.test/graphql', {
					method: 'POST',
					headers: {
						accept: 'application/json',
						'content-type': 'application/json',
					},
					body: JSON.stringify({ query }),
					signal: AbortSignal.timeout(10_000),
				}),
			);
			const body = (await response.json()) as {
				data?: unknown;
				errors?: unknown[];
			};
			const compared = outcomes(expected, body);
			if (!Bun.deepEquals(compared.received, compared.expected, true))
				failures.push({ index, query, ...compared, errors: body.errors });
		}
	} finally {
		await router.dispose({ timeout: 100 });
	}
	return { total: cases.length, failures };
}

/** One run per suite, whichever test asks first and in whatever order. */
const results = new Map<string, Promise<SuiteResult>>();
function resultOf(id: string): Promise<SuiteResult> {
	let result = results.get(id);
	if (!result) {
		result = runSuite(id);
		results.set(id, result);
	}
	return result;
}

async function readDoc(path: string): Promise<string> {
	return Bun.file(new URL(`../../${path}`, import.meta.url)).text();
}

describe('federation gateway audit', () => {
	test.each(SUITES)(
		'%s',
		async (id) => {
			const { total, failures } = await resultOf(id);
			expect(total).toBeGreaterThan(0);

			const listed = EXPECTED_FAILURES[id] ?? {};
			const failed = new Map(
				failures.map((failure) => [failure.index, failure]),
			);
			if (process.env['GRAXIA_AUDIT_REPORT'] && failures.length > 0)
				console.info(id, JSON.stringify(failures, null, 1));
			// A case that fails and is not listed: a regression, or a new entry to add with its reason.
			expect(failures.filter((failure) => !(failure.index in listed))).toEqual(
				[],
			);
			// A listed case that passes now, or that the suite no longer has: remove it from expected-failures.ts.
			expect(
				Object.keys(listed)
					.map(Number)
					.filter((index) => !failed.has(index)),
			).toEqual([]);
			// A listed case that fails another way than recorded: look at it, then update `received`.
			for (const [index, { received }] of Object.entries(listed))
				expect({ index, ...failed.get(Number(index))?.received }).toEqual({
					index,
					...received,
				});
		},
		60_000,
	);

	test('in production, a field that cannot be planned gives `data: null`, is masked and reaches onUnexpected', async () => {
		const id = 'corrupted-supergraph-node-id';
		const supergraph = await (await get(`${origin}/${id}/supergraph`)).text();
		const [first] = (await (
			await get(`${origin}/${id}/tests`)
		).json()) as AuditCase[];
		const unexpected: unknown[] = [];
		const before = process.env['NODE_ENV'];
		process.env['NODE_ENV'] = 'production';
		let router: ReturnType<typeof createRouter>;
		try {
			router = createRouter({
				supergraph,
				onUnexpected: (error) => unexpected.push(error),
			});
		} finally {
			if (before === undefined) delete process.env['NODE_ENV'];
			else process.env['NODE_ENV'] = before;
		}
		try {
			const result = await router.execute({ document: first?.query ?? '' });
			expect(result.data).toBeNull();
			expect(result.errors).toHaveLength(1);
			expect(result.errors?.[0]?.message).toBe('Unexpected error.');
			expect(
				result.errors?.[0]?.extensions?.['CRITICAL_ERROR'],
			).toBeUndefined();
			expect(JSON.stringify(result)).not.toContain('Was not able to find');
			expect(unexpected).toHaveLength(1);
			expect(unexpected[0]).toBeInstanceOf(PlanFailedError);
			expect((unexpected[0] as PlanFailedError).code).toBe(
				'SUBGRAPH_PLAN_FAILED',
			);
			expect((unexpected[0] as PlanFailedError).message).toStartWith(
				'Was not able to find any options for ',
			);
		} finally {
			await router.dispose({ timeout: 100 });
		}
	});

	test('with maskErrors: false, it is SUBGRAPH_PLAN_FAILED with a fix, `data: null` and no mark', async () => {
		const id = 'corrupted-supergraph-node-id';
		const supergraph = await (await get(`${origin}/${id}/supergraph`)).text();
		const [first] = (await (
			await get(`${origin}/${id}/tests`)
		).json()) as AuditCase[];
		const unexpected: unknown[] = [];
		const router = createRouter({
			supergraph,
			maskErrors: false,
			onUnexpected: (error) => unexpected.push(error),
		});
		try {
			const result = await router.execute({ document: first?.query ?? '' });
			expect(result.data).toBeNull();
			expect(result.errors).toHaveLength(1);
			const [error] = result.errors ?? [];
			expect(error?.message).toStartWith(
				'Was not able to find any options for ',
			);
			expect(error?.extensions?.['code']).toBe('SUBGRAPH_PLAN_FAILED');
			expect(error?.extensions?.['fix']).toContain('compose it again');
			expect(error?.extensions?.['CRITICAL_ERROR']).toBeUndefined();
			expect(unexpected).toEqual([]);
		} finally {
			await router.dispose({ timeout: 100 });
		}
	});

	test('every suite listed in expected-failures.ts exists', () => {
		const unknown = Object.keys(EXPECTED_FAILURES).filter(
			(id) => !SUITES.includes(id),
		);
		expect(unknown).toEqual([]);
	});

	test('the README gives the measured score and the pinned version', async () => {
		const all = await Promise.all(SUITES.map(resultOf));
		const total = all.reduce((sum, suite) => sum + suite.total, 0);
		const failing = all.reduce((sum, suite) => sum + suite.failures.length, 0);
		expect(failing).toBe(EXPECTED_FAILURE_COUNT);
		const version =
			manifest.devDependencies['@graphql-hive/federation-gateway-audit'];
		expect(version).toMatch(/^\d+\.\d+\.\d+$/);
		const readme = await readDoc('README.md');
		expect(readme).toContain(
			`(\`@graphql-hive/federation-gateway-audit\` ${version})`,
		);
		expect(readme).toContain(
			`${total - failing} of the ${total} cases of the ${SUITES.length} suites`,
		);
		// The README's table: one row per listed suite, with its count.
		for (const [id, cases] of Object.entries(EXPECTED_FAILURES))
			expect(readme).toMatch(
				new RegExp(`\\| \`${id}\`\\s+\\| ${Object.keys(cases).length}\\s+\\|`),
			);
	}, 120_000);

	test('the guide names every suite with a listed case, and leaves the score to the README', async () => {
		const guide = await readDoc('docs/guide/router.md');
		const section = guide.slice(
			guide.indexOf('\n## Compatibility'),
			guide.indexOf('\n## Not yet'),
		);
		for (const id of Object.keys(EXPECTED_FAILURES))
			expect(section).toContain(`\`${id}\``);
		// The score lives in the README only.
		expect(section).not.toMatch(/\d+ (of|cases|suites)/);
	});
});
