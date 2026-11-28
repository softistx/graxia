import { describe, expect, test } from 'bun:test';
import type { KeyValueCache } from '@softistx/graxia';
import { createPlanCache } from './cache';
import { createHotTracker, MAX_TEXT_LENGTH } from './hot';
import { type ResolvedPlanCache, resolvePlanCache } from './options';

const resolved = (
	option: Parameters<typeof resolvePlanCache>[0] = {},
): ResolvedPlanCache => {
	const value = resolvePlanCache(option);
	if (!value) throw new Error('planCache is off');
	return value;
};

function mapStore() {
	const map = new Map<string, string>();
	const writes: { key: string; ttlMs: number | undefined }[] = [];
	const store: KeyValueCache<string> = {
		async get(key) {
			return map.get(key);
		},
		async set(key, value, options) {
			writes.push({ key, ttlMs: options?.ttlMs });
			map.set(key, value);
		},
		async delete(key) {
			return map.delete(key);
		},
	};
	return { map, store, writes };
}

/** A tracker over a store, with a clock the test moves. */
function tracked(prefix?: string) {
	const { map, store, writes } = mapStore();
	const clock = { at: 1_000_000 };
	const cache = createPlanCache(
		resolved({
			store,
			ttlMs: 60_000,
			...(prefix ? { keyPrefix: prefix } : {}),
		}),
	);
	return {
		map,
		writes,
		clock,
		hot: createHotTracker(cache, () => clock.at),
		cache,
	};
}

describe('the hot tracker', () => {
	test('counts a document and lists only those seen twice, hottest first', () => {
		const { hot } = tracked();
		expect(hot.touch('{ a }', null, true)).toBe(1);
		expect(hot.touch('{ b }', null, true)).toBe(1);
		expect(hot.touch('{ b }', null, true)).toBe(2);
		expect(hot.touch('{ b }', null, true)).toBe(3);
		expect(hot.touch('{ a }', null, true)).toBe(2);
		expect(hot.seen('{ a }', null)).toBe(2);
		expect(hot.seen('{ z }', null)).toBe(0);
		expect(hot.top(5).map((e) => e.text)).toEqual(['{ b }', '{ a }']);
		hot.touch('{ c }', null, true);
		expect(hot.top(5).map((e) => e.text)).toEqual(['{ b }', '{ a }']);
	});

	test('tells one operation name from another', () => {
		const { hot } = tracked();
		hot.touch('query A { a } query B { b }', 'A', true);
		hot.touch('query A { a } query B { b }', 'B', true);
		expect(hot.seen('query A { a } query B { b }', 'A')).toBe(1);
	});

	test('evicts the least used document at 500', () => {
		const { hot } = tracked();
		for (let i = 0; i < 500; i++) hot.touch(`{ f${i} }`, null, true);
		for (let i = 1; i < 500; i++) hot.touch(`{ f${i} }`, null, true);
		// `{ f0 }` has been seen once, the others twice: it goes first.
		hot.touch('{ new }', null, true);
		expect(hot.seen('{ f0 }', null)).toBe(0);
		expect(hot.seen('{ f1 }', null)).toBe(2);
		expect(hot.seen('{ new }', null)).toBe(1);
	});

	test('flushes only shareable documents, with the ttl and under the prefix', async () => {
		const { hot, map, writes } = tracked('app:plan:');
		for (let i = 0; i < 2; i++) {
			hot.touch('{ shared }', null, true);
			hot.touch('{ a(x: 1) }', null, false);
		}
		await hot.flush();
		expect(writes).toEqual([{ key: 'app:plan:hot', ttlMs: 60_000 }]);
		const list = JSON.parse(map.get('app:plan:hot') ?? '[]');
		expect(list.map((e: { text: string }) => e.text)).toEqual(['{ shared }']);
	});

	test('never writes a document longer than the cap to the store', async () => {
		const { hot, map } = tracked();
		const long = `{ ${'x'.repeat(MAX_TEXT_LENGTH)} }`;
		for (let i = 0; i < 2; i++) {
			hot.touch(long, null, true);
			hot.touch('{ short }', null, true);
		}
		await hot.flush();
		const list = JSON.parse(map.get('graxia:plan:hot') ?? '[]');
		expect(list.map((e: { text: string }) => e.text)).toEqual(['{ short }']);
	});

	test('writes nothing when no document was seen twice', async () => {
		const { hot, writes } = tracked();
		hot.touch('{ once }', null, true);
		await hot.flush();
		expect(writes).toEqual([]);
	});

	test('flushes on its own at most every 30 seconds', async () => {
		const { hot, writes, clock } = tracked();
		hot.touch('{ a }', null, true);
		hot.touch('{ a }', null, true);
		clock.at += 29_000;
		hot.touch('{ a }', null, true);
		await Promise.resolve();
		expect(writes).toHaveLength(0);
		clock.at += 2_000;
		hot.touch('{ a }', null, true);
		await Promise.resolve();
		await Promise.resolve();
		expect(writes).toHaveLength(1);
		hot.touch('{ a }', null, true);
		await Promise.resolve();
		expect(writes).toHaveLength(1);
	});

	test('loads what another router flushed, and takes the larger count', async () => {
		const { hot, map } = tracked();
		map.set(
			'graxia:plan:hot',
			JSON.stringify([
				{ text: '{ a }', operationName: null, hits: 7 },
				{ text: '{ b }', operationName: 'B', hits: 3 },
			]),
		);
		hot.touch('{ a }', null, true);
		await hot.load();
		expect(hot.seen('{ a }', null)).toBe(7);
		expect(hot.top(5).map((e) => [e.text, e.operationName])).toEqual([
			['{ a }', null],
			['{ b }', 'B'],
		]);
	});

	test('a malformed or poisoned hot list teaches nothing', async () => {
		const { hot, map } = tracked();
		const load = async (value: string) => {
			map.set('graxia:plan:hot', value);
			await hot.load();
		};
		await load('not json');
		await load('{"text":"{ a }"}');
		await load(
			JSON.stringify([
				null,
				7,
				{ text: 5, hits: 3 },
				{ text: '{ a }', hits: 'many' },
				{ text: '{ b }', hits: null },
				{ text: `{ ${'x'.repeat(MAX_TEXT_LENGTH)} }`, hits: 3 },
			]),
		);
		// 1e999 parses to Infinity, which JSON.stringify cannot write.
		await load('[{"text":"{ c }","hits":1e999}]');
		expect(hot.top(10)).toEqual([]);
		await load(JSON.stringify([{ text: '{ ok }', hits: 2 }]));
		expect(hot.top(10).map((e) => e.text)).toEqual(['{ ok }']);
	});

	test('a store that fails costs nothing', async () => {
		const failing: KeyValueCache<string> = {
			get: () => Promise.reject(new Error('down')),
			set: () => Promise.reject(new Error('down')),
			delete: async () => false,
		};
		const cache = createPlanCache(resolved({ store: failing }));
		const hot = createHotTracker(cache);
		hot.touch('{ a }', null, true);
		hot.touch('{ a }', null, true);
		await hot.flush();
		await hot.load();
		expect(hot.seen('{ a }', null)).toBe(2);
	});
});
