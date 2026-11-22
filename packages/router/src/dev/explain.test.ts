import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { openRecorder } from '../plan/record';
import { phaseHarness } from '../plugins/harness.test-util';
import {
	EXPLAIN_HEADER,
	explainPlugin,
	type QueryPlan,
	queryPlanOf,
} from './explain';

const { fx, routerWith, stop } = phaseHarness();
beforeEach(() => fx.reset());
afterAll(stop);

const CROSS = '{ latestReview { body author { name } } }';

type Result = { data?: unknown; extensions?: { queryPlan?: QueryPlan } };

async function ask(
	router: Awaited<ReturnType<typeof routerWith>>,
	headers: Record<string, string> = {},
	query = CROSS,
): Promise<Result> {
	const response = await router.fetch(
		new Request('http://router.local/graphql', {
			method: 'POST',
			headers: { 'content-type': 'application/json', ...headers },
			body: JSON.stringify({ query }),
		}),
	);
	return (await response.json()) as Result;
}

const ASK = { [EXPLAIN_HEADER]: '1' };

async function inProduction<T>(run: () => Promise<T>): Promise<T> {
	const before = process.env['NODE_ENV'];
	process.env['NODE_ENV'] = 'production';
	try {
		return await run();
	} finally {
		if (before === undefined) delete process.env['NODE_ENV'];
		else process.env['NODE_ENV'] = before;
	}
}

describe('extensions.queryPlan', () => {
	test('with the option, the header and no production: the subgraph per field, the fetch order and the durations', async () => {
		await using router = await routerWith([], { explain: true });
		const result = await ask(router, ASK);
		expect(result.data).toBeTruthy();
		const plan = result.extensions?.queryPlan;
		expect(plan?.supergraph).toBe(router.supergraph.id);
		expect(
			plan?.fields.find((f) => f.field === 'latestReview')?.subgraphs,
		).toEqual(['reviews']);
		expect(plan?.fields.find((f) => f.field === 'author')?.subgraphs).toEqual([
			'users',
		]);
		expect(plan?.fetches.map((call) => call.subgraph)).toEqual([
			'reviews',
			'users',
		]);
		expect(plan?.fetches.map((call) => call.order)).toEqual([1, 2]);
		for (const call of plan?.fetches ?? []) {
			expect(call.durationMs).toBeGreaterThanOrEqual(0);
			expect(call.status).toBe('ok');
		}
		expect(plan?.totalMs).toBeGreaterThanOrEqual(0);
	});

	test('without the header there is no extension', async () => {
		await using router = await routerWith([], { explain: true });
		const result = await ask(router);
		expect(result.data).toBeTruthy();
		expect(result.extensions).toBeUndefined();
	});

	test('a header that is not 1 adds none', async () => {
		await using router = await routerWith([], { explain: true });
		expect((await ask(router, { [EXPLAIN_HEADER]: '0' })).extensions).toBe(
			undefined,
		);
	});

	test('without the option there is no extension, whatever the header', async () => {
		await using router = await routerWith([]);
		expect((await ask(router, ASK)).extensions).toBeUndefined();
	});

	test('with NODE_ENV=production there is no extension, with the option and the header', async () => {
		await using router = await inProduction(() =>
			routerWith([], { explain: true, maskErrors: true }),
		);
		const result = await ask(router, ASK);
		expect(result.data).toBeTruthy();
		expect(result.extensions).toBeUndefined();
	});

	test('a failed call is an error entry', async () => {
		await using router = await routerWith([], { explain: true });
		fx.knobs.nameFails = true;
		const plan = (await ask(router, ASK)).extensions?.queryPlan;
		expect(plan?.fetches.some((call) => call.status === 'error')).toBe(true);
	});
});

describe('queryPlanOf', () => {
	test('uses the whole plan of a cache hit and orders the calls by start', () => {
		const step = (index: number, field: string, fetches: string[]) => ({
			index,
			kind: 'root' as const,
			typeName: 'Query',
			subgraph: 'a',
			fields: [field],
			fetches,
			dependsOn: [],
		});
		const plan = queryPlanOf({
			supergraph: 's',
			operationName: null,
			cache: 'hit',
			steps: [],
			planned: [step(0, 'x', []), step(1, 'y', ['b'])],
			fetches: [
				{
					subgraph: 'b',
					transport: 'http',
					startedAt: 5,
					durationMs: 1.234,
					status: 'ok',
				},
				{
					subgraph: 'a',
					transport: 'http',
					startedAt: 0,
					durationMs: 2,
					status: 'ok',
				},
			],
		});
		expect(plan.fields.map((f) => [f.field, f.subgraphs])).toEqual([
			['x', ['a']],
			['y', ['b']],
		]);
		expect(
			plan.fetches.map((c) => [c.order, c.subgraph, c.durationMs]),
		).toEqual([
			[1, 'a', 2],
			[2, 'b', 1.23],
		]);
		expect(plan.totalMs).toBe(6.23);
	});
});

describe('queryPlanOf errors', () => {
	const record = {
		supergraph: 's',
		operationName: null,
		cache: 'off',
		steps: [],
		fetches: [
			{
				subgraph: 'users',
				transport: 'http',
				startedAt: 0,
				durationMs: 1,
				status: 'error',
				error: 'fetch failed: http://10.0.0.5:4001/graphql',
				errorCode: 'SUBGRAPH_UNAVAILABLE',
			},
			{
				subgraph: 'reviews',
				transport: 'http',
				startedAt: 1,
				durationMs: 1,
				status: 'error',
				error: 'boom at http://10.0.0.6/graphql',
			},
		],
	} as never;

	test('verbatim carries the message, coded only the code', () => {
		expect(queryPlanOf(record, 'verbatim').fetches[0]?.error).toContain(
			'10.0.0.5',
		);
		const coded = queryPlanOf(record, 'coded').fetches;
		expect(coded[0]?.error).toBe('SUBGRAPH_UNAVAILABLE');
		expect(coded[1]?.error).toBe('SUBGRAPH_ERROR');
		expect(JSON.stringify(coded)).not.toContain('10.0.0');
	});
});

describe('a streamed result', () => {
	function run(result: unknown): unknown {
		const state = new Map();
		openRecorder(state as never, 's', null);
		const hook = explainPlugin().onExecute as (input: never) => unknown;
		const after = hook({
			request: new Request('http://x/graphql', {
				headers: { [EXPLAIN_HEADER]: '1' },
			}),
			state,
		} as never) as (input: never) => void;
		let set: unknown;
		after({
			result,
			setResult: (value: unknown) => {
				set = value;
			},
		} as never);
		return set;
	}

	test('gets no queryPlan, a single result does (same hook, same state)', () => {
		expect(run({ data: {} })).toBeDefined();
		expect(
			run({
				initialResult: { data: {}, hasNext: true },
				subsequentResults: (async function* () {})(),
			}),
		).toBeUndefined();
		expect(run((async function* () {})())).toBeUndefined();
	});
});
