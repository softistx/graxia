import { GraxiaConfigError, type KeyValueCache } from '@softistx/graxia';
import { DEFAULT_KEY_PREFIX } from './key';

/** How the router warms its plan cache after a cold start and after a swap. */
export interface WarmupOptions {
	/** How many of the hottest documents (by hit count) are planned again; 20 by default. */
	top?: number;
	/** The longest a swap waits for the warm-up, in milliseconds; 2000 by default. The warm-up goes on in the background past it. */
	budgetMs?: number;
}

/** The `planCache` option of `createRouter`. */
export interface PlanCacheOptions {
	/**
	 * Where the plans are shared: any `KeyValueCache`, such as `redisCache`
	 * from `@softistx/graxia-redis`. A plan is stored as JSON. The memory cache
	 * in front of it always holds the plans this router used.
	 */
	store?: KeyValueCache<string>;
	/**
	 * What every key written to the store starts with; `graxia:plan:` by default.
	 * Give routers that share a store but not their traffic a prefix each: the
	 * hot list is one key under it.
	 */
	keyPrefix?: string;
	/** The most plans the memory cache holds before the least recently used goes; 500 by default. */
	max?: number;
	/** How long a plan lives, in milliseconds; one hour by default. */
	ttlMs?: number;
	/** The warm-up after a cold start and after a swap; `false` turns it off. */
	warmup?: false | WarmupOptions;
}

/** {@link PlanCacheOptions} with their defaults. */
export interface ResolvedPlanCache {
	readonly store: KeyValueCache<string> | undefined;
	readonly keyPrefix: string;
	readonly max: number;
	readonly ttlMs: number;
	readonly warmup: false | { readonly top: number; readonly budgetMs: number };
	/** How long one read or write of the store may take before the router goes on without it. */
	readonly storeTimeoutMs: number;
}

export const DEFAULT_PLAN_CACHE_MAX = 500;
export const DEFAULT_PLAN_CACHE_TTL_MS = 3_600_000;
export const DEFAULT_WARMUP_TOP = 20;
export const DEFAULT_WARMUP_BUDGET_MS = 2000;
const STORE_TIMEOUT_MS = 100;

function whole(name: string, value: unknown, fallback: number): number {
	if (value === undefined) return fallback;
	if (typeof value !== 'number' || !Number.isInteger(value) || value < 1)
		throw new GraxiaConfigError(
			`${name} must be a whole number of at least 1; got ${JSON.stringify(value)}.`,
		);
	return value;
}

/** Checks `planCache` and applies its defaults; `undefined` when it is `false`. Throws a `GraxiaConfigError` for a value it cannot use. */
export function resolvePlanCache(
	option: false | PlanCacheOptions | undefined,
): ResolvedPlanCache | undefined {
	if (option === false) return undefined;
	const given = option ?? {};
	if (typeof given !== 'object' || given === null || Array.isArray(given))
		throw new GraxiaConfigError('planCache must be false or an object.');
	const { store, warmup } = given;
	if (
		store !== undefined &&
		(typeof store?.get !== 'function' ||
			typeof store.set !== 'function' ||
			typeof store.delete !== 'function')
	)
		throw new GraxiaConfigError(
			'planCache.store must be a KeyValueCache (get, set, delete), such as redisCache from @softistx/graxia-redis.',
		);
	if (
		given.keyPrefix !== undefined &&
		(typeof given.keyPrefix !== 'string' || given.keyPrefix === '')
	)
		throw new GraxiaConfigError(
			`planCache.keyPrefix must be a non-empty string; got ${JSON.stringify(given.keyPrefix)}.`,
		);
	let resolved: ResolvedPlanCache['warmup'] = {
		top: DEFAULT_WARMUP_TOP,
		budgetMs: DEFAULT_WARMUP_BUDGET_MS,
	};
	if (warmup === false) resolved = false;
	else if (warmup !== undefined)
		resolved = {
			top: whole('planCache.warmup.top', warmup.top, DEFAULT_WARMUP_TOP),
			budgetMs: whole(
				'planCache.warmup.budgetMs',
				warmup.budgetMs,
				DEFAULT_WARMUP_BUDGET_MS,
			),
		};
	return {
		store,
		keyPrefix: given.keyPrefix ?? DEFAULT_KEY_PREFIX,
		max: whole('planCache.max', given.max, DEFAULT_PLAN_CACHE_MAX),
		ttlMs: whole('planCache.ttlMs', given.ttlMs, DEFAULT_PLAN_CACHE_TTL_MS),
		warmup: resolved,
		storeTimeoutMs: STORE_TIMEOUT_MS,
	};
}
