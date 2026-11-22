import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { KeyValueCache } from '@softistx/graxia';
import { createRouter } from '../create-router';
import {
	startVersion,
	supergraphFile,
	until,
	type Version,
} from '../supergraph/versions.test-util';

let v1: Version;
let v2: Version;
beforeAll(async () => {
	[v1, v2] = await Promise.all([startVersion('v1'), startVersion('v2')]);
});
afterAll(() => Promise.all([v1.stop(), v2.stop()]));

const HOT = '{ me { id } }';
const WARM = '{ me { name } }';
const COLD = '{ me { id name } }';

/** A router over a supergraph file the test replaces; its swaps are made by `reload()`. */
async function routerOver(options: Record<string, unknown>) {
	const dir = await supergraphFile(v1.sdl);
	const router = createRouter({
		supergraph: { file: dir.file, watch: false },
		onUnexpected: false,
		...options,
	} as never);
	await router.ready;
	return {
		router,
		dir,
		async [Symbol.asyncDispose]() {
			await router.dispose();
			await dir.remove();
		},
	};
}

/** Serves each document `times` times, so its hit count is known. */
async function serve(
	router: Awaited<ReturnType<typeof routerOver>>['router'],
	counts: Record<string, number>,
) {
	for (const [document, times] of Object.entries(counts))
		for (let i = 0; i < times; i++) await router.execute({ document });
}

describe('a swap', () => {
	test('changes the key: the plan of the old supergraph is never served again', async () => {
		await using at = await routerOver({ planCache: { warmup: false } });
		const { router, dir } = at;
		const first = router.supergraph.id;
		expect((await router.explain(HOT)).cache).toBe('miss');
		expect((await router.explain(HOT)).cache).toBe('hit');
		await dir.replace(v2.sdl);
		await router.reload();
		expect(router.supergraph.id).not.toBe(first);
		const after = await router.explain(HOT);
		expect(after.cache).toBe('miss');
		expect(after.supergraph).toBe(router.supergraph.id);
	});

	test('re-plans the hottest documents under the new key, and only those', async () => {
		await using at = await routerOver({
			planCache: { warmup: { top: 2, budgetMs: 2000 } },
		});
		const { router, dir } = at;
		await serve(router, { [HOT]: 5, [WARM]: 3, [COLD]: 1 });
		await dir.replace(v2.sdl);
		await router.reload();
		expect((await router.explain(HOT)).cache).toBe('hit');
		expect((await router.explain(WARM)).cache).toBe('hit');
		expect((await router.explain(COLD)).cache).toBe('miss');
	});

	test('with no warm-up the new generation starts cold', async () => {
		await using at = await routerOver({ planCache: { warmup: false } });
		const { router, dir } = at;
		await serve(router, { [HOT]: 2 });
		await dir.replace(v2.sdl);
		await router.reload();
		expect((await router.explain(HOT)).cache).toBe('miss');
	});

	test('never waits for the warm-up past its budget', async () => {
		let hung = false;
		const store: KeyValueCache<string> = {
			get: () => (hung ? new Promise(() => {}) : Promise.resolve(undefined)),
			set: () => (hung ? new Promise(() => {}) : Promise.resolve()),
			delete: async () => false,
		};
		await using at = await routerOver({
			planCache: { store, warmup: { top: 20, budgetMs: 120 } },
		});
		const { router, dir } = at;
		await serve(router, { [HOT]: 3, [WARM]: 2, [COLD]: 1 });
		hung = true;
		await dir.replace(v2.sdl);
		const started = performance.now();
		const swapped = await router.reload();
		expect(swapped.changed).toBe(true);
		expect(performance.now() - started).toBeLessThan(1500);
		await until(() => router.supergraph.id === swapped.id);
	});
});

describe('the warm-up budget', () => {
	test('stops planning when its budget is spent, whatever the store costs', async () => {
		let slow = false;
		const map = new Map<string, string>();
		const store: KeyValueCache<string> = {
			get: async (key) => map.get(key),
			async set(key, value) {
				if (slow) await Bun.sleep(50);
				map.set(key, value);
			},
			delete: async (key) => map.delete(key),
		};
		await using at = await routerOver({
			planCache: { store, warmup: { top: 10, budgetMs: 60 } },
		});
		const { router, dir } = at;
		const documents = Array.from(
			{ length: 10 },
			(_, i) => `{ a${i}: me { id } }`,
		);
		await serve(router, Object.fromEntries(documents.map((d) => [d, 2])));
		await Bun.sleep(100);
		slow = true;
		await dir.replace(v2.sdl);
		const started = performance.now();
		const swapped = await router.reload();
		expect(swapped.changed).toBe(true);
		expect(performance.now() - started).toBeLessThan(200);
		await until(() => router.supergraph.id === swapped.id);
		const warmed = [];
		for (const document of documents)
			if ((await router.explain(document)).cache === 'hit')
				warmed.push(document);
		expect(warmed.length).toBeGreaterThan(0);
		expect(warmed.length).toBeLessThan(10);
	});
});

describe('a cold start', () => {
	test('learns the hot list another router left in the shared store, and plans it', async () => {
		const map = new Map<string, string>();
		const store: KeyValueCache<string> = {
			get: async (key) => map.get(key),
			set: async (key, value) => void map.set(key, value),
			delete: async (key) => map.delete(key),
		};
		const planCache = { store, warmup: { top: 5, budgetMs: 2000 } };
		await using first = await routerOver({ planCache });
		await serve(first.router, { [HOT]: 4, [WARM]: 2 });
		await first.dir.replace(v2.sdl);
		await first.router.reload();
		const listKey = [...map.keys()].find((key) => key.endsWith(':hot'));
		expect(listKey).toBeDefined();
		// Only the hot list stays: the second router has to plan.
		for (const key of [...map.keys()]) if (key !== listKey) map.delete(key);
		await using second = await routerOver({ planCache });
		const hit = async () => (await second.router.explain(HOT)).cache;
		await until(() => map.size > 1);
		expect(await hit()).toBe('hit');
	});
});
