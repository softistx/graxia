import { describe, expect, test } from 'bun:test';
import type {
	Transport,
	TransportRequest,
	TransportResponse,
} from '@graphiql/toolkit';
import { explainTransport } from './explain-transport';
import { createPlanStore, EXPLAIN_HEADER } from './plan';

const PLAN = {
	operationName: 'Reviews',
	cache: 'hit',
	fields: [{ type: 'Query', field: 'a', subgraphs: ['s'], step: 0 }],
	fetches: [],
	totalMs: 1,
};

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
		expect(state.kind === 'plan' && state.plan.fields).toHaveLength(1);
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

	test('chunks, a batch and a subscription never set a plan', async () => {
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
		expect(store.get().kind).toBe('none');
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

	test('a plan, then a subscription, then none', async () => {
		const store = createPlanStore();
		await run(
			explainTransport(
				fake(async () => reply(WITH_PLAN)),
				store,
			),
			{
				query: '{ a }',
			},
		);
		expect(store.get().kind).toBe('plan');
		await run(
			explainTransport(
				fake(() => chunks(WITH_PLAN)),
				store,
			),
			{
				query: 'subscription { a }',
			},
		);
		expect(store.get().kind).toBe('none');
	});

	test('an error or an abort before the end leaves none', async () => {
		const store = createPlanStore();
		await run(
			explainTransport(
				fake(async () => reply(WITH_PLAN)),
				store,
			),
			{
				query: '{ a }',
			},
		);
		const failing = explainTransport(
			fake(async () => {
				throw new Error('boom');
			}),
			store,
		);
		await run(failing, { query: '{ a }' }).catch(() => {});
		expect(store.get().kind).toBe('none');
		await run(
			explainTransport(
				fake(async () => reply(WITH_PLAN)),
				store,
			),
			{
				query: '{ a }',
			},
		);
		const sent = explainTransport(
			fake(() => chunks(WITH_PLAN)),
			store,
		).send({
			query: '{ a }',
		});
		if ('then' in sent) throw new Error('expected a stream');
		const iterator = sent[Symbol.asyncIterator]();
		await iterator.next();
		await iterator.return?.();
		expect(store.get().kind).toBe('none');
	});
});
