import { describe, expect, test } from 'bun:test';
import type { KeyValueCache } from '@softistx/graxia';
import { createPlanCache } from './cache';
import { type ResolvedPlanCache, resolvePlanCache } from './options';
import type { PlanStep } from './record';

const step = (typeName: string): PlanStep => ({
	index: 0,
	kind: 'root',
	typeName,
	subgraph: 'users',
	fields: ['me'],
	fetches: [],
	dependsOn: [],
});

const resolved = (
	option: Parameters<typeof resolvePlanCache>[0] = {},
): ResolvedPlanCache => {
	const value = resolvePlanCache(option);
	if (!value) throw new Error('planCache is off');
	return value;
};

/** A string store over a map, counting what it is asked. */
function mapStore() {
	const map = new Map<string, string>();
	const store: KeyValueCache<string> = {
		async get(key) {
			return map.get(key);
		},
		async set(key, value) {
			map.set(key, value);
		},
		async delete(key) {
			return map.delete(key);
		},
	};
	return { map, store };
}

describe('the memory cache', () => {
	test('holds at most max plans: the least recently used goes first', async () => {
		const cache = createPlanCache(resolved({ max: 2 }));
		await cache.set('a', [step('A')], true);
		await cache.set('b', [step('B')], true);
		await cache.get('a');
		await cache.set('c', [step('C')], true);
		expect(await cache.get('a')).toBeDefined();
		expect(await cache.get('b')).toBeUndefined();
		expect(await cache.get('c')).toBeDefined();
	});

	test('a plan expires after ttlMs', async () => {
		let clock = 1000;
		const cache = createPlanCache(resolved({ ttlMs: 50 }), () => clock);
		await cache.set('a', [step('A')], true);
		clock += 49;
		expect(await cache.get('a')).toBeDefined();
		clock += 2;
		expect(await cache.get('a')).toBeUndefined();
	});
});

describe('the store', () => {
	test('a plan is stored as JSON and read back by another cache over the same store', async () => {
		const { map, store } = mapStore();
		const first = createPlanCache(resolved({ store }));
		await first.set('k', [step('Query')], true);
		expect(JSON.parse(map.get('k') ?? '')).toEqual({
			v: 1,
			steps: [step('Query')],
		});
		const second = createPlanCache(resolved({ store }));
		expect(await second.get('k')).toEqual([step('Query')]);
	});

	test('a corrupt or foreign value is a miss', async () => {
		const { map, store } = mapStore();
		const cache = createPlanCache(resolved({ store }));
		for (const bad of ['not json', '{"v":2,"steps":[]}', 'null', '{"v":1}']) {
			map.set('k', bad);
			expect(await cache.get('k')).toBeUndefined();
		}
	});

	test('a plan that is not shared stays out of the store', async () => {
		const { map, store } = mapStore();
		const cache = createPlanCache(resolved({ store }));
		await cache.set('k', [step('Query')], false);
		expect(map.size).toBe(0);
		expect(await cache.local('k')).toBeDefined();
	});

	test('a poisoned store is a miss: every shape of a step is checked', async () => {
		const { map, store } = mapStore();
		const cache = createPlanCache(resolved({ store }));
		const good = step('Query');
		const poisons: unknown[] = [
			[{ ...good, kind: 'other' }],
			[{ ...good, typeName: 3 }],
			[{ ...good, subgraph: null }],
			[{ ...good, fields: [1] }],
			[{ ...good, fetches: 'users' }],
			[{ ...good, dependsOn: [0] }],
			[{ ...good, dependsOn: [-1] }],
			[{ ...good, dependsOn: [0.5] }],
			[{ ...good, index: 1 }],
			['step'],
			[null],
			{ 0: good },
		];
		for (const steps of poisons) {
			map.set('k', JSON.stringify({ v: 1, steps }));
			expect(await cache.shared('k')).toBeUndefined();
		}
		map.set('k', JSON.stringify({ v: 1, steps: [good] }));
		expect(await cache.shared('k')).toEqual([good]);
	});

	test('a store that throws costs a miss, never an error', async () => {
		const store: KeyValueCache<string> = {
			get: () => Promise.reject(new Error('down')),
			set: () => Promise.reject(new Error('down')),
			delete: () => Promise.reject(new Error('down')),
		};
		const cache = createPlanCache(resolved({ store }));
		await cache.set('k', [step('Query')], true);
		expect(await cache.get('k')).toBeDefined();
		const cold = createPlanCache(resolved({ store }));
		expect(await cold.get('k')).toBeUndefined();
	});

	test('a store that never answers is given up on after its timeout', async () => {
		const store: KeyValueCache<string> = {
			get: () => new Promise(() => {}),
			set: () => new Promise(() => {}),
			delete: () => new Promise(() => {}),
		};
		const cache = createPlanCache(resolved({ store }));
		const started = performance.now();
		await cache.set('k', [step('Query')], true);
		expect(await cache.get('other')).toBeUndefined();
		expect(performance.now() - started).toBeLessThan(1000);
	});
});

describe('the option', () => {
	test('false turns the cache off', () => {
		expect(resolvePlanCache(false)).toBeUndefined();
	});

	test('a bad value is refused by name', () => {
		expect(() => resolvePlanCache({ max: 0 })).toThrow('planCache.max');
		expect(() => resolvePlanCache({ ttlMs: 1.5 })).toThrow('planCache.ttlMs');
		expect(() => resolvePlanCache({ warmup: { top: -1 } })).toThrow(
			'planCache.warmup.top',
		);
		expect(() => resolvePlanCache({ store: {} as never })).toThrow(
			'planCache.store',
		);
		const noDelete = { get: async () => undefined, set: async () => {} };
		expect(() => resolvePlanCache({ store: noDelete as never })).toThrow(
			'planCache.store',
		);
		expect(() => resolvePlanCache({ keyPrefix: '' })).toThrow(
			'planCache.keyPrefix',
		);
	});

	test('the defaults', () => {
		expect(resolved()).toMatchObject({
			max: 500,
			ttlMs: 3_600_000,
			warmup: { top: 20, budgetMs: 2000 },
		});
	});
});
