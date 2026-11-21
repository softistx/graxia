import { afterAll, describe, expect, test } from 'bun:test';
import { serve } from '@graphql-hive/federation-gateway-audit';
import { createRouter } from '../create-router';
import { EXPECTED_FAILURE_COUNT, EXPECTED_FAILURES } from './expected-failures';

/** One case of a suite, as its `/tests` endpoint lists it. */
interface AuditCase {
	query: string;
	expected: { data?: unknown; errors?: boolean };
}

/** What the audit compares: `data`, and whether there are errors when the case says so. */
interface Outcome {
	data: unknown;
	errors: boolean | null;
}

/** A case the router answered differently from what the audit expects. */
interface Failure {
	index: number;
	query: string;
	expected: Outcome;
	received: Outcome;
	errors: unknown;
}

/** A port nothing listens on: the audit's `serve` takes a number, never 0. */
async function freePort(): Promise<number> {
	const probe = Bun.serve({ port: 0, fetch: () => new Response() });
	const port = probe.port as number;
	await probe.stop(true);
	return port;
}

async function get(url: string): Promise<Response> {
	const response = await fetch(url, {
		headers: { accept: 'application/json' },
	});
	if (response.status !== 200)
		throw new Error(`${url} answered ${response.status}`);
	return response;
}

// The audit serves every suite from one server: its supergraph, its cases and
// its subgraphs, whose urls in the supergraph point back at the same origin.
const port = await freePort();
const audit = await serve(port);
const origin = `http://localhost:${port}`;
const SUITES = (await (await get(`${origin}/ids`)).json()) as string[];

afterAll(() => audit.close());

/** The audit's own comparison, from its runner (`src/test.ts`). */
function outcomes(
	expected: AuditCase['expected'],
	body: { data?: unknown; errors?: unknown[] },
): { expected: Outcome; received: Outcome } {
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
async function runSuite(
	id: string,
): Promise<{ total: number; failures: Failure[] }> {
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

const score = { passed: 0, total: 0, suites: 0 };

describe('federation gateway audit', () => {
	test.each(SUITES)(
		'%s',
		async (id) => {
			const { total, failures } = await runSuite(id);
			expect(total).toBeGreaterThan(0);
			score.suites += 1;
			score.total += total;
			score.passed += total - failures.length;

			const listed = EXPECTED_FAILURES[id] ?? {};
			const failed = new Set(failures.map((failure) => failure.index));
			const unlisted = failures.filter((failure) => !(failure.index in listed));
			const stale = Object.keys(listed)
				.map(Number)
				.filter((index) => !failed.has(index));
			if (process.env['GRAXIA_AUDIT_REPORT'] && failures.length > 0)
				console.info(id, JSON.stringify(failures, null, 1));
			// A case that fails and is not listed: a regression, or a new entry to add with its reason.
			expect(unlisted).toEqual([]);
			// A listed case that passes now, or that the suite no longer has: remove it from expected-failures.ts.
			expect(stale).toEqual([]);
		},
		60_000,
	);

	test('every suite listed in expected-failures.ts exists', () => {
		const unknown = Object.keys(EXPECTED_FAILURES).filter(
			(id) => !SUITES.includes(id),
		);
		expect(unknown).toEqual([]);
	});

	test('the score is the one the README gives', async () => {
		expect(score.suites).toBe(SUITES.length);
		expect(score.total - score.passed).toBe(EXPECTED_FAILURE_COUNT);
		const readme = await Bun.file(
			new URL('../../README.md', import.meta.url),
		).text();
		expect(readme).toContain(
			`${score.passed} of the ${score.total} cases of the ${score.suites} suites`,
		);
	});
});
