import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { definePlugin } from '@softistx/graxia';
import { createTelemetry, memoryExporter } from '@softistx/telemetry';
import { phaseHarness } from '../plugins/harness.test-util';
import { until } from '../supergraph/versions.test-util';
import { createRouterTelemetry } from '../telemetry';
import { type PlanRecord, planRecordOf } from './record';

const { fx, routerWith, stop } = phaseHarness();
beforeEach(() => fx.reset());
afterAll(stop);

const CROSS = '{ latestReview { body author { name } } }';

function traced() {
	const exporter = memoryExporter();
	const instance = createTelemetry('router-test', {
		batch: 1,
		exporters: [exporter],
	});
	return {
		instance,
		spans: exporter.spans,
		named: (name: string) => exporter.spans.filter((s) => s.name === name),
	};
}

describe('spans', () => {
	test('a request has one plan span and a request span per call, as its children', async () => {
		const t = traced();
		await using router = await routerWith([], {
			telemetry: { instance: t.instance },
		});
		await router.execute({ document: CROSS });
		await t.instance.flush();
		const [plan] = t.named('graphql.router.plan');
		const requests = t.named('graphql.subgraph.request');
		expect(t.named('graphql.router.plan')).toHaveLength(1);
		expect(requests.map((s) => s.attributes['graxia.subgraph.name'])).toEqual([
			'reviews',
			'users',
		]);
		for (const request of requests) {
			expect(request.parent).toBe(plan?.context.spanId);
			expect(String(request.context.traceId)).toBe(
				String(plan?.context.traceId),
			);
			expect(request.kind).toBe('client');
			expect(request.status).toBe('ok');
			expect(request.attributes['graxia.subgraph.status']).toBe('ok');
			expect(request.attributes['graxia.subgraph.transport']).toBe('http');
		}
		expect(plan?.kind).toBe('internal');
		expect(plan?.attributes['graxia.supergraph.id']).toBe(router.supergraph.id);
		expect(plan?.attributes['graxia.plan.steps']).toBe(2);
	});

	test('the cache attribute says miss, then hit', async () => {
		const t = traced();
		await using router = await routerWith([], {
			telemetry: { instance: t.instance },
		});
		await router.execute({ document: CROSS });
		await until(() => fx.calls.length > 0);
		await router.explain(CROSS);
		await router.execute({ document: CROSS });
		await t.instance.flush();
		const plans = t.named('graphql.router.plan');
		expect(plans.map((s) => s.attributes['graxia.plan.cache'])).toEqual([
			'miss',
			'hit',
		]);
		const calls = t.named('graphql.subgraph.request');
		expect(calls.map((s) => s.attributes['graxia.plan.cache'])).toEqual([
			'miss',
			'miss',
			'hit',
			'hit',
		]);
	});

	test('the traceparent that reaches a subgraph names the call span', async () => {
		const t = traced();
		await using router = await routerWith([], {
			telemetry: { instance: t.instance },
		});
		await router.execute({ document: CROSS });
		await t.instance.flush();
		const requests = t.named('graphql.subgraph.request');
		expect(fx.calls).toHaveLength(2);
		for (const [index, call] of fx.calls.entries()) {
			const span = requests[index];
			expect(call.headers.get('traceparent')).toBe(
				`00-${span?.context.traceId}-${span?.context.spanId}-01`,
			);
		}
	});

	test('a failed call is an error span', async () => {
		const t = traced();
		await using router = await routerWith([], {
			telemetry: { instance: t.instance },
		});
		await router.execute({ document: '{ crash }' });
		await t.instance.flush();
		const [call] = t.named('graphql.subgraph.request');
		expect(call?.attributes['graxia.subgraph.status']).toBe('error');
	});

	test('telemetry: false opens no span and sends no traceparent', async () => {
		const t = traced();
		await using router = await routerWith([], { telemetry: false });
		await router.execute({ document: CROSS });
		await t.instance.flush();
		expect(t.spans).toEqual([]);
		expect(fx.calls[0]?.headers.get('traceparent')).toBeNull();
	});

	test('no span carries a variable, a header or a document text', async () => {
		const t = traced();
		await using router = await routerWith([], {
			telemetry: { instance: t.instance },
		});
		await router.execute({
			document: 'query Q($id: ID!) { user(id: $id) { name } }',
			variables: { id: 'secret-user-id' },
			operationName: 'Q',
			headers: { authorization: 'Bearer secret-token' },
		} as never);
		await t.instance.flush();
		expect(t.spans.length).toBeGreaterThan(0);
		const allowed = new Set([
			'graxia.plan.cache',
			'graxia.supergraph.id',
			'graphql.operation.name',
			'graxia.plan.steps',
			'graxia.subgraph.name',
			'graxia.subgraph.status',
			'graxia.subgraph.transport',
			'graxia.subgraph.attempt',
		]);
		for (const span of t.spans) {
			// The router's own spans carry these attributes and no others.
			if (
				['graphql.router.plan', 'graphql.subgraph.request'].includes(span.name)
			)
				for (const key of Object.keys(span.attributes))
					expect([key, allowed.has(key)]).toEqual([key, true]);
			const text = JSON.stringify(span);
			expect(text).not.toContain('secret-user-id');
			expect(text).not.toContain('secret-token');
		}
	});
});

describe('createRouterTelemetry', () => {
	test('is undefined when the telemetry peer is not installed', () => {
		expect(createRouterTelemetry(undefined, null)).toBeUndefined();
		expect(
			createRouterTelemetry({ instance: traced().instance }, null),
		).toBeUndefined();
	});

	test('is undefined for false, even when the peer is installed', () => {
		expect(createRouterTelemetry(false)).toBeUndefined();
	});
});

describe('a plan the shared store answers late', () => {
	test('leaves the plan span and the record as they were once execution has started', async () => {
		const map = new Map<string, string>();
		let gate: (() => void) | undefined;
		let hold = false;
		const store = {
			async get(key: string) {
				if (hold) await new Promise<void>((resolve) => (gate = resolve));
				return map.get(key);
			},
			async set(key: string, value: string) {
				map.set(key, value);
			},
			async delete(key: string) {
				return map.delete(key);
			},
		};
		// A first router plans the document and shares it through the store.
		await using writer = await routerWith([], { planCache: { store } });
		await writer.execute({ document: CROSS });
		await writer.execute({ document: CROSS });
		await until(() => [...map.keys()].some((k) => !k.endsWith('hot')));
		// A second router starts cold: its request misses memory, the store answers late.
		const t = traced();
		let state: Parameters<typeof planRecordOf>[0] | undefined;
		const spy = definePlugin({
			name: 'spy',
			onExecute: ({ state: s }) => {
				state = s;
			},
		});
		await using reader = await routerWith([spy], {
			planCache: { store },
			telemetry: { instance: t.instance },
		});
		hold = true;
		const result = await reader.execute({ document: CROSS });
		expect(result.errors).toBeUndefined();
		await until(() => gate !== undefined);
		gate?.();
		await Bun.sleep(20);
		await t.instance.flush();
		const [plan] = t.named('graphql.router.plan');
		expect(plan?.attributes['graxia.plan.cache']).toBe('miss');
		const record: PlanRecord | undefined = state && planRecordOf(state);
		expect(record?.cache).toBe('miss');
		expect(record?.planned).toBeUndefined();
	});
});
