import type { PlanCache } from './cache';
import type { HotTracker } from './hot';
import type { ResolvedPlanCache } from './options';

/** What the plan runtime works with, shared by the generations of one router. */
export interface PlanContext {
	/** The checked `planCache` option. */
	readonly options: ResolvedPlanCache;
	readonly cache: PlanCache;
	readonly hot: HotTracker;
	/** The documents waiting to be planned in the background, by key. */
	readonly pending: Map<string, Promise<void>>;
	/** The last of the background plans: the next one starts after it. */
	tail: Promise<unknown>;
}
