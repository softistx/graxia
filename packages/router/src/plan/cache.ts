import { createMemoryCache, type KeyValueCache } from '@softistx/graxia';
import type { ResolvedPlanCache } from './options';
import type { PlanStep } from './record';

/** What a plan is stored as: JSON of the steps, so any string store holds it. */
interface Stored {
	readonly v: 1;
	readonly steps: readonly PlanStep[];
}

/** The plan cache: the plans of this router in memory, and a shared store behind them when one is given. */
export interface PlanCache {
	/** The plan under `key`, or `undefined`. A store that fails or is slow is as good as an empty one. */
	get(key: string): Promise<readonly PlanStep[] | undefined>;
	/** Keeps the plan in memory and, when there is a store, in it. */
	set(key: string, steps: readonly PlanStep[]): Promise<void>;
	/** The shared store, for what shares its lifetime (the hot list). */
	readonly store: KeyValueCache<string> | undefined;
	/** `fn` against the store, bounded by its timeout; `undefined` when there is none or it fails. */
	bounded<T>(
		fn: (store: KeyValueCache<string>) => Promise<T>,
	): Promise<T | undefined>;
}

/** Reads a stored plan; `undefined` for anything that is not one (another version, a corrupt value). */
function parse(text: string | undefined): readonly PlanStep[] | undefined {
	if (text === undefined) return undefined;
	try {
		const stored = JSON.parse(text) as Partial<Stored> | null;
		return stored?.v === 1 && Array.isArray(stored.steps)
			? stored.steps
			: undefined;
	} catch {
		return undefined;
	}
}

/** Creates the plan cache of a router. `now` is the clock the memory cache expires with. */
export function createPlanCache(
	options: ResolvedPlanCache,
	now: () => number = Date.now,
): PlanCache {
	const memory = createMemoryCache<readonly PlanStep[]>({
		maxEntries: options.max,
		now,
	});
	const { store, storeTimeoutMs } = options;
	const bounded: PlanCache['bounded'] = async (fn) => {
		if (!store) return undefined;
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			return await Promise.race([
				fn(store),
				new Promise<undefined>((resolve) => {
					timer = setTimeout(resolve, storeTimeoutMs, undefined);
				}),
			]);
		} catch {
			// A store that is down costs a cache miss, never a request.
			return undefined;
		} finally {
			clearTimeout(timer);
		}
	};
	return {
		store,
		bounded,
		async get(key) {
			const local = await memory.get(key);
			if (local) return local;
			const shared = parse(await bounded((s) => s.get(key)));
			if (shared) await memory.set(key, shared, { ttlMs: options.ttlMs });
			return shared;
		},
		async set(key, steps) {
			await memory.set(key, steps, { ttlMs: options.ttlMs });
			const value: Stored = { v: 1, steps };
			await bounded((s) =>
				s.set(key, JSON.stringify(value), { ttlMs: options.ttlMs }),
			);
		},
	};
}
