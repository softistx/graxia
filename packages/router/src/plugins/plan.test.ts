import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { GraxiaConfigError } from '@softistx/graxia';
import { bareState } from '../plan/dry';
import { defineRouterPlugin } from './define';
import { createRouterPluginEngine } from './engine';
import { phaseHarness } from './harness.test-util';
import { runPlanStep } from './plan';
import type { OnPlanPayload, RouterPlugin } from './types';

const { fx, routerWith, stop } = phaseHarness();
beforeEach(() => fx.reset());
afterAll(stop);

/** A plugin that logs each plan step, its targets, and each call, in order. */
function planLog(log: string[]): RouterPlugin {
	return defineRouterPlugin({
		name: 'plan-log',
		onPlan: ({ kind, typeName, subgraph, fieldNodes }) => {
			const fields = fieldNodes.map((node) => node.name.value).join(',');
			log.push(`plan ${kind} ${typeName} from ${subgraph}: ${fields}`);
			return ({ subgraphs }) => {
				log.push(`planned ${typeName} -> ${subgraphs.join(',')}`);
			};
		},
		onSubgraphRequest: ({ subgraph }) => {
			log.push(`call ${subgraph}`);
		},
	});
}

describe('onPlan through a router', () => {
	test('a root step, then an entity step, each before its fetch', async () => {
		const log: string[] = [];
		await using router = await routerWith([planLog(log)]);
		const { data } = await router.execute({
			document: '{ latestReview { body author { name } } }',
		});
		expect(data?.['latestReview']).toMatchObject({ author: { name: 'Ada' } });
		expect(log).toEqual([
			'plan root Query from reviews: latestReview',
			'planned Query -> reviews',
			'call reviews',
			'plan entity User from reviews: author',
			'planned User -> users',
			'call users',
		]);
	});

	test('one root step per subgraph; a mutation is a step of Mutation', async () => {
		const log: string[] = [];
		await using router = await routerWith([planLog(log)]);
		await router.execute({ document: '{ me { name } products { name } }' });
		expect(log.filter((line) => line.startsWith('plan ')).sort()).toEqual([
			'plan root Query from products: products',
			'plan root Query from users: me',
		]);
		log.length = 0;
		await router.execute({
			document: 'mutation { rename(id: "u1", name: "Grace") { name } }',
		});
		expect(log).toEqual([
			'plan root Mutation from users: rename',
			'planned Mutation -> users',
			'call users',
		]);
	});

	test('an entity step is reported once, however many objects it completes', async () => {
		const log: string[] = [];
		await using router = await routerWith([planLog(log)]);
		const { errors } = await router.execute({
			document: '{ me { reviews { product { name } } } }',
		});
		expect(errors).toBeUndefined();
		expect(log.filter((line) => line.startsWith('plan '))).toEqual([
			'plan root Query from users: me',
			'plan entity User from users: me',
			'plan entity Product from reviews: product',
		]);
	});

	test('a hook that throws on an entity step fails every object of the step, once', async () => {
		const failure = new Error('no plan');
		let ran = 0;
		const plugin = defineRouterPlugin({
			name: 'no-products',
			onPlan: ({ kind, typeName }) => {
				if (kind !== 'entity' || typeName !== 'Product') return;
				ran += 1;
				throw failure;
			},
		});
		const unexpected: unknown[] = [];
		const rejections: unknown[] = [];
		const onRejection = (reason: unknown) => rejections.push(reason);
		process.on('unhandledRejection', onRejection);
		await using router = await routerWith([plugin], {
			maskErrors: true,
			onUnexpected: (error: unknown) => {
				unexpected.push(error);
			},
		});
		const { data, errors } = await router.execute({
			document: '{ me { reviews { product { name } } } }',
		});
		// A rejection nothing handles is reported after the microtasks.
		await new Promise((resolve) => setTimeout(resolve, 10));
		process.off('unhandledRejection', onRejection);
		const me = data?.['me'] as { reviews: unknown[] } | undefined;
		const reviews = me?.reviews ?? [];
		expect(reviews.length).toBeGreaterThan(1);
		// `Product.name` is nullable: the failed field is null in every object.
		expect(reviews).toEqual(reviews.map(() => ({ product: { name: null } })));
		expect(errors?.map((error) => [error.message, error.path])).toEqual(
			reviews.map((_, index) => [
				'Unexpected error.',
				['me', 'reviews', index, 'product', 'name'],
			]),
		);
		expect(unexpected).toEqual(reviews.map(() => failure));
		expect(ran).toBe(1);
		expect(fx.calls.map((call) => call.subgraph)).toEqual(['users', 'reviews']);
		expect(rejections).toEqual([]);
	});

	test('a step that needs no other subgraph is not an entity step', async () => {
		const log: string[] = [];
		await using router = await routerWith([planLog(log)]);
		await router.execute({ document: '{ me { name } }' });
		expect(log).toEqual([
			'plan root Query from users: me',
			'planned Query -> users',
			'call users',
		]);
	});

	test("the context of the operation is the payload's", async () => {
		const seen: unknown[] = [];
		const plugin = defineRouterPlugin({
			name: 'ctx',
			onContext: () => ({ tenant: 'acme' }),
			onPlan: ({ context }) => {
				seen.push(context.tenant);
			},
		});
		await using router = await routerWith([plugin]);
		await router.execute({ document: '{ me { name } }' });
		expect(seen).toEqual(['acme']);
	});

	test('a hook that throws fails the fields of the step', async () => {
		const plugin = defineRouterPlugin({
			name: 'async-plan',
			// @ts-expect-error onPlan is synchronous
			onPlan: async () => {},
		});
		const unexpected: unknown[] = [];
		await using router = await routerWith([plugin], {
			maskErrors: true,
			onUnexpected: (error: unknown) => {
				unexpected.push(error);
			},
		});
		const { data, errors } = await router.execute({
			document: '{ me { name } }',
		});
		expect(data).toEqual({ me: null });
		expect(errors?.[0]?.message).toBe('Unexpected error.');
		expect(unexpected[0]).toBeInstanceOf(GraxiaConfigError);
		expect(fx.calls).toEqual([]);
	});
});

describe('runPlanStep', () => {
	const step = {
		kind: 'root',
		typeName: 'Query',
		subgraph: 'users',
		fieldNodes: [],
		state: bareState(),
	} as unknown as OnPlanPayload<unknown>;
	const hooksOf = (...plugins: RouterPlugin[]) =>
		createRouterPluginEngine(plugins).hooks.onPlan;

	test('the after-hooks run in reverse order with the targets', () => {
		const log: string[] = [];
		const named = (name: string) =>
			defineRouterPlugin({
				name,
				onPlan: () => {
					log.push(name);
					return ({ subgraphs }) => {
						log.push(`${name} done ${subgraphs.join()}`);
					};
				},
			});
		runPlanStep(hooksOf(named('a'), named('b')), step, ['users']);
		expect(log).toEqual(['a', 'b', 'b done users', 'a done users']);
	});

	test('a hook that returns a promise is refused, by name', () => {
		const plugin = { name: 'slow', onPlan: async () => {} } as never;
		expect(() => runPlanStep(hooksOf(plugin), step, [])).toThrow(
			new GraxiaConfigError(
				'Plugin "slow" onPlan must be synchronous: it returned a promise. Planning does not wait for a hook; do the asynchronous work in onSubgraphRequest.',
			),
		);
	});

	test('a throw stops the later hooks; the after-hooks before it still run', () => {
		const log: string[] = [];
		const first = defineRouterPlugin({
			name: 'first',
			onPlan: () => () => {
				log.push('first done');
			},
		});
		const fails = defineRouterPlugin({
			name: 'fails',
			onPlan: () => {
				throw new Error('no plan');
			},
		});
		const never = defineRouterPlugin({
			name: 'never',
			onPlan: () => {
				log.push('never');
			},
		});
		expect(() => runPlanStep(hooksOf(first, fails, never), step, [])).toThrow(
			'no plan',
		);
		expect(log).toEqual(['first done']);
	});
});
