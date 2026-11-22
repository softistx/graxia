import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { GraxiaConfigError } from '@softistx/graxia';
import { defineRouterPlugin } from '../plugins/define';
import { phaseHarness } from '../plugins/harness.test-util';
import { type PlanRecord, planRecordOf } from './record';

const { fx, routerWith, stop } = phaseHarness();
beforeEach(() => fx.reset());
afterAll(stop);

const CROSS = '{ latestReview { body author { name } } }';

/** Sends `query` over HTTP, the way a client does. */
const post = (
	router: { fetch(request: Request): Response | Promise<Response> },
	query: string,
) =>
	router.fetch(
		new Request('http://router.local/graphql', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ query }),
		}),
	);

/** A plugin that keeps the plan record each execution ends with. */
function recording(records: (PlanRecord | undefined)[]) {
	return defineRouterPlugin({
		name: 'recording',
		onExecute:
			({ state }) =>
			() => {
				records.push(planRecordOf(state));
			},
	});
}

describe('router.explain', () => {
	test('returns the steps and the subgraphs, and calls no subgraph', async () => {
		await using router = await routerWith([]);
		const record = await router.explain(CROSS);
		expect(fx.calls).toEqual([]);
		expect(record.fetches).toEqual([]);
		expect(record.supergraph).toBe(router.supergraph.id);
		expect(record.steps.map((s) => [s.kind, s.subgraph, ...s.fetches])).toEqual(
			[
				['root', 'reviews', 'reviews'],
				['entity', 'reviews', 'users'],
			],
		);
		expect(record.steps[1]?.dependsOn).toEqual([0]);
	});

	test('plans a mutation without running it', async () => {
		await using router = await routerWith([]);
		const record = await router.explain(
			'mutation { rename(id: "u1", name: "Zed") { name } }',
		);
		expect(record.steps.map((s) => s.subgraph)).toEqual(['users']);
		expect(fx.calls).toEqual([]);
		expect(
			(await router.execute({ document: '{ me { name } }' })).data,
		).toEqual({ me: { name: 'Ada' } });
	});

	test('serves the second explain of a document from the plan cache', async () => {
		await using router = await routerWith([]);
		expect((await router.explain(CROSS)).cache).toBe('miss');
		const again = await router.explain(`
			{ latestReview { body # same document
			  author { name } } }`);
		expect(again.cache).toBe('hit');
		expect(again.steps).toHaveLength(2);
	});

	test('takes variables and an operation name, and does not cache a plan made with variables', async () => {
		await using router = await routerWith([]);
		const document = `query Who($full: Boolean!) { me { id name @include(if: $full) } }
			query Other { latestReview { body } }`;
		const record = await router.explain({
			document,
			variables: { full: true },
			operationName: 'Who',
		});
		expect(record.operationName).toBe('Who');
		expect(record.cache).toBe('off');
		expect(record.steps.map((s) => s.subgraph)).toEqual(['users']);
	});

	test('refuses an invalid document, an ambiguous one and a subscription', async () => {
		await using router = await routerWith([]);
		const refused = (source: string) =>
			router.explain(source).catch((error: unknown) => error);
		for (const source of [
			'{ nope }',
			'{ me { id } ',
			'query A { me { id } } query B { me { id } }',
			'subscription { tick }',
		])
			expect(await refused(source)).toBeInstanceOf(GraxiaConfigError);
		expect(String(await refused('{ nope }'))).toContain('router.explain');
	});

	test('with the plan cache off, every explain plans again', async () => {
		await using router = await routerWith([], { planCache: false });
		expect((await router.explain(CROSS)).cache).toBe('off');
		expect((await router.explain(CROSS)).cache).toBe('off');
	});
});

describe('the plan record of a real request', () => {
	test('holds the steps and the calls in order, with durations', async () => {
		const records: (PlanRecord | undefined)[] = [];
		await using router = await routerWith([recording(records)], {
			planCache: false,
		});
		await post(router, CROSS);
		const record = records[0];
		expect(record?.cache).toBe('off');
		expect(record?.steps.map((s) => s.kind)).toEqual(['root', 'entity']);
		expect(record?.fetches.map((f) => f.subgraph)).toEqual([
			'reviews',
			'users',
		]);
		for (const fetch of record?.fetches ?? []) {
			expect(fetch.status).toBe('ok');
			expect(fetch.transport).toBe('http');
			expect(fetch.durationMs).toBeGreaterThanOrEqual(0);
		}
		const [first, second] = record?.fetches ?? [];
		expect(second?.startedAt ?? 0).toBeGreaterThanOrEqual(
			first?.startedAt ?? 1,
		);
	});

	test('a plan cache hit brings the whole plan before the first call', async () => {
		const seen: (PlanRecord | undefined)[] = [];
		const early = defineRouterPlugin({
			name: 'early',
			onSubgraphRequest: ({ state }) => {
				seen.push(planRecordOf(state));
			},
		});
		await using router = await routerWith([early]);
		await router.execute({ document: CROSS });
		await router.explain(CROSS);
		seen.length = 0;
		await router.execute({ document: CROSS });
		expect(seen[0]?.cache).toBe('hit');
		expect(seen[0]?.planned?.map((s) => s.kind)).toEqual(['root', 'entity']);
	});

	test('a host onPlan hook does not see an explain', async () => {
		const planned: string[] = [];
		const watching = defineRouterPlugin({
			name: 'watching',
			onPlan: ({ kind }) => {
				planned.push(kind);
			},
		});
		await using router = await routerWith([watching]);
		await router.explain(CROSS);
		expect(planned).toEqual([]);
		await router.execute({ document: CROSS });
		expect(planned).toEqual(['root', 'entity']);
	});
});
