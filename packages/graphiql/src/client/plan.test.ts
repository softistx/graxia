import { describe, expect, test } from 'bun:test';
import {
	createPlanStore,
	EXPLAIN_HEADER,
	explainFetcher,
	parseQueryPlan,
	planOf,
} from './plan';

const PLAN = {
	supergraph: 'abc',
	operationName: 'Reviews',
	cache: 'hit',
	fields: [
		{ type: 'Query', field: 'latestReview', subgraphs: ['reviews'], step: 0 },
		{ type: 'Review', field: 'author', subgraphs: ['users'], step: 1 },
	],
	fetches: [
		{
			order: 1,
			subgraph: 'reviews',
			transport: 'http',
			startMs: 0,
			durationMs: 3.5,
			status: 'ok',
		},
		{
			order: 2,
			subgraph: 'users',
			transport: 'http',
			startMs: 4,
			durationMs: 2,
			status: 'error',
			error: 'boom',
		},
	],
	totalMs: 6,
};

describe('parseQueryPlan', () => {
	test('reads a plan', () => {
		const plan = parseQueryPlan(PLAN);
		expect(plan?.operationName).toBe('Reviews');
		expect(plan?.fields[1]?.subgraphs).toEqual(['users']);
		expect(plan?.fetches[1]?.error).toBe('boom');
		expect(plan?.totalMs).toBe(6);
	});

	test('refuses what is not a plan', () => {
		expect(parseQueryPlan(undefined)).toBeUndefined();
		expect(parseQueryPlan('plan')).toBeUndefined();
		expect(parseQueryPlan({ ...PLAN, totalMs: 'x' })).toBeUndefined();
		expect(parseQueryPlan({ ...PLAN, fields: [{ type: 1 }] })).toBeUndefined();
		expect(
			parseQueryPlan({
				...PLAN,
				fetches: [{ ...PLAN.fetches[0], status: 'x' }],
			}),
		).toBeUndefined();
	});

	test('an anonymous operation has a null name', () => {
		expect(
			parseQueryPlan({ ...PLAN, operationName: null })?.operationName,
		).toBe(null);
	});
});

describe('planOf', () => {
	test('reads extensions.queryPlan of a response', () => {
		expect(planOf({ data: {}, extensions: { queryPlan: PLAN } })?.cache).toBe(
			'hit',
		);
	});

	test('a response without the extension has none', () => {
		expect(planOf({ data: {} })).toBeUndefined();
		expect(planOf({ extensions: {} })).toBeUndefined();
		expect(planOf(null)).toBeUndefined();
	});
});

describe('explainFetcher', () => {
	test('sends the header, keeps the others and stores the plan', async () => {
		const seen: unknown[] = [];
		const store = createPlanStore();
		const fetcher = explainFetcher(async (_params, options) => {
			seen.push(options?.headers);
			return { data: { a: 1 }, extensions: { queryPlan: PLAN } };
		}, store);
		expect(store.get().kind).toBe('idle');
		await fetcher({ query: '{ a }' }, { headers: { authorization: 'x' } });
		expect(seen).toEqual([{ authorization: 'x', [EXPLAIN_HEADER]: '1' }]);
		const state = store.get();
		expect(state.kind === 'plan' && state.plan.fields).toHaveLength(2);
	});

	test('a response without a plan is "none"', async () => {
		const store = createPlanStore();
		await explainFetcher(async () => ({ data: {} }), store)({ query: '{ a }' });
		expect(store.get().kind).toBe('none');
	});

	test('notifies its subscribers, until they leave', async () => {
		const store = createPlanStore();
		let calls = 0;
		const leave = store.subscribe(() => calls++);
		store.set({ data: {} });
		leave();
		store.set({ data: {} });
		expect(calls).toBe(1);
	});

	test('a streamed answer passes through untouched', async () => {
		const stream = (async function* () {
			yield { data: {} };
		})();
		const store = createPlanStore();
		const got = explainFetcher(
			() => stream,
			store,
		)({ query: 'subscription { a }' });
		expect(got).toBe(stream);
		expect(store.get().kind).toBe('idle');
	});
});
