import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { createTelemetry, memoryExporter } from '@softistx/telemetry';
import { phaseHarness } from '../plugins/harness.test-util';
import { until } from '../supergraph/versions.test-util';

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
});
