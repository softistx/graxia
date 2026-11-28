import { describe, expect, test } from 'bun:test';
import type {
	Transport,
	TransportRequest,
	TransportResponse,
} from '@graphiql/toolkit';
import {
	createPlanStore,
	EXPLAIN_HEADER,
	explainTransport,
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

const reply = (body: unknown): TransportResponse => ({
	ok: true,
	body: body as TransportResponse['body'],
	timing: { totalMs: 1 },
	size: {},
});

function fake(
	send: (request: TransportRequest) => ReturnType<Transport['send']>,
): Transport {
	return {
		url: 'http://x/graphql',
		method: 'POST',
		supportedMethods: ['POST'],
		send,
	};
}

async function run(
	transport: Transport,
	request: TransportRequest,
): Promise<void> {
	const sent = transport.send(request);
	if ('then' in sent) await sent;
	else for await (const _ of sent) void _;
}

const WITH_PLAN = { data: { a: 1 }, extensions: { queryPlan: PLAN } };
const chunks = (...items: unknown[]) =>
	(async function* () {
		for (const item of items) yield reply(item);
	})();

describe('explainTransport', () => {
	test('sends the header, keeps the others and stores the plan', async () => {
		const seen: unknown[] = [];
		const store = createPlanStore();
		const transport = explainTransport(
			fake(async (request) => {
				seen.push(request.headers);
				return reply(WITH_PLAN);
			}),
			store,
		);
		expect(store.get().kind).toBe('idle');
		await run(transport, { query: '{ a }', headers: { authorization: 'x' } });
		expect(seen).toEqual([{ authorization: 'x', [EXPLAIN_HEADER]: '1' }]);
		const state = store.get();
		expect(state.kind === 'plan' && state.plan.fields).toHaveLength(2);
	});

	test('a response without a plan is "none"', async () => {
		const store = createPlanStore();
		await run(
			explainTransport(
				fake(async () => reply({ data: {} })),
				store,
			),
			{ query: '{ a }' },
		);
		expect(store.get().kind).toBe('none');
	});

	test('a single-value stream gives the plan', async () => {
		const store = createPlanStore();
		await run(
			explainTransport(
				fake(() => chunks(WITH_PLAN)),
				store,
			),
			{ query: '{ a }' },
		);
		expect(store.get().kind).toBe('plan');
	});

	test('chunks, a batch and a subscription leave the store untouched', async () => {
		const store = createPlanStore();
		const cases: [string, ReturnType<Transport['send']>][] = [
			[
				'{ a @defer }',
				chunks({ ...WITH_PLAN, hasNext: true }, { hasNext: false }),
			],
			['{ a }', chunks({ ...WITH_PLAN, hasNext: true })],
			['{ a }', Promise.resolve(reply([WITH_PLAN]))],
			['subscription { a }', chunks(WITH_PLAN)],
		];
		for (const [query, answer] of cases)
			await run(
				explainTransport(
					fake(() => answer),
					store,
				),
				{ query },
			);
		expect(store.get().kind).toBe('idle');
	});

	test('the schema introspection leaves it idle', async () => {
		const store = createPlanStore();
		await run(
			explainTransport(
				fake(async () => reply(WITH_PLAN)),
				store,
			),
			{
				query: 'query IntrospectionQuery { __typename }',
				operationName: 'IntrospectionQuery',
			},
		);
		expect(store.get().kind).toBe('idle');
	});

	test('the store notifies its subscribers, until they leave', () => {
		const store = createPlanStore();
		let calls = 0;
		const leave = store.subscribe(() => calls++);
		store.set({ data: {} });
		leave();
		store.set({ data: {} });
		expect(calls).toBe(1);
	});
});
