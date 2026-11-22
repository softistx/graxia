import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import type { KeyValueCache } from '@softistx/graxia';
import { phaseHarness } from '../plugins/harness.test-util';
import { until } from '../supergraph/versions.test-util';
import { MAX_PENDING } from './queue';

const { fx, routerWith, stop } = phaseHarness();
beforeEach(() => fx.reset());
afterAll(stop);

const CROSS = '{ latestReview { body author { name } } }';

/** A store over a map that logs its writes; `delayMs` slows each `set`. */
function loggedStore(delayMs = 0) {
	const map = new Map<string, string>();
	const sets: string[] = [];
	const store: KeyValueCache<string> = {
		get: async (key) => map.get(key),
		async set(key, value) {
			sets.push(key);
			if (delayMs) await Bun.sleep(delayMs);
			map.set(key, value);
		},
		delete: async (key) => map.delete(key),
	};
	return { map, sets, store };
}

const plansIn = (keys: Iterable<string>, prefix = 'graxia:plan:') =>
	[...keys].filter((key) => key.startsWith(prefix) && !key.endsWith(':hot'));

describe('the background plan queue', () => {
	test('a document seen once is neither planned nor stored', async () => {
		const { map, store } = loggedStore();
		await using router = await routerWith([], { planCache: { store } });
		await router.execute({ document: CROSS });
		await Bun.sleep(100);
		expect(plansIn(map.keys())).toEqual([]);
		expect((await router.explain(CROSS)).cache).toBe('miss');
	});

	test('a document seen twice is planned in the background and stored', async () => {
		const { map, store } = loggedStore();
		await using router = await routerWith([], { planCache: { store } });
		await router.execute({ document: CROSS });
		await router.execute({ document: CROSS });
		await until(() => plansIn(map.keys()).length === 1);
		expect((await router.explain(CROSS)).cache).toBe('hit');
	});

	test('explain keeps a one-off plan in memory and out of the store', async () => {
		const { sets, store } = loggedStore();
		await using router = await routerWith([], { planCache: { store } });
		expect((await router.explain(CROSS)).cache).toBe('miss');
		expect((await router.explain(CROSS)).cache).toBe('hit');
		await Bun.sleep(50);
		expect(plansIn(sets)).toEqual([]);
	});

	test('a flood of distinct documents queues at most MAX_PENDING plans', async () => {
		const { sets, store } = loggedStore(40);
		await using router = await routerWith([], { planCache: { store } });
		const flood = 3 * MAX_PENDING;
		for (let round = 0; round < 2; round++)
			for (let i = 0; i < flood; i++)
				await router.execute({ document: `{ f${i}: latestReview { body } }` });
		// The queue works one plan at a time, 40 ms each: let it drain.
		await Bun.sleep((MAX_PENDING + 5) * 45);
		const stored = plansIn(sets).length;
		expect(stored).toBeGreaterThan(0);
		expect(stored).toBeLessThan(flood);
		expect(stored).toBeLessThanOrEqual(MAX_PENDING + 5);
	});

	test('keyPrefix scopes the keys written to the store', async () => {
		const { map, store } = loggedStore();
		await using router = await routerWith([], {
			planCache: { store, keyPrefix: 'tenant-a:' },
		});
		await router.execute({ document: CROSS });
		await router.execute({ document: CROSS });
		await until(() => plansIn(map.keys(), 'tenant-a:').length === 1);
		expect(plansIn(map.keys())).toEqual([]);
	});

	test('a request does not wait for a store that hangs', async () => {
		const store: KeyValueCache<string> = {
			get: () => new Promise(() => {}),
			set: () => new Promise(() => {}),
			delete: async () => false,
		};
		await using router = await routerWith([], { planCache: { store } });
		const started = performance.now();
		const result = await router.execute({ document: CROSS });
		expect(result.errors).toBeUndefined();
		expect(performance.now() - started).toBeLessThan(90);
	});
});
