import type { DocumentNode } from 'graphql';
import { createRouterTelemetry, type RouterTelemetry } from '../telemetry';
import { createPlanCache, type PlanCache } from './cache';
import type { PlanContext } from './context';
import type { PlanTarget } from './dry';
import { type ExplainInput, explain } from './explain';
import { createHotTracker, type HotTracker } from './hot';
import {
	type PlanCacheOptions,
	type ResolvedPlanCache,
	resolvePlanCache,
} from './options';
import { type Lookup, lookup } from './queue';
import type { PlanRecord } from './record';
import { coldStart, type WarmResult, warm } from './warm';

export type { ExplainInput, Lookup, WarmResult };

/** The plan cache and what works on it, shared by the generations of one router. */
export interface PlanRuntime {
	/** The checked `planCache` option; `undefined` when it is `false`. */
	readonly options: ResolvedPlanCache | undefined;
	readonly cache: PlanCache | undefined;
	readonly hot: HotTracker | undefined;
	readonly telemetry: RouterTelemetry | undefined;
	/** Counts the document, reads its plan from memory and, for a miss, plans it in the background. */
	lookup(
		target: PlanTarget,
		document: DocumentNode,
		operationName: string | null,
	): Promise<Lookup>;
	/** The plan of a document, without fetching anything. */
	explain(target: PlanTarget, input: ExplainInput): Promise<PlanRecord>;
	/** Plans the hottest documents again on `target`, within the warm-up's budget. */
	warm(target: PlanTarget): Promise<WarmResult>;
	/** Learns the hot list the store holds, then warms `target`. */
	coldStart(target: PlanTarget): Promise<WarmResult>;
	/** The most the warm-up lets a swap wait; 0 when there is no warm-up. */
	readonly budgetMs: number;
}

/** Creates the runtime of a router from its `planCache` and `telemetry` options. */
export function createPlanRuntime(
	option: false | PlanCacheOptions | undefined,
	telemetryOption?: unknown,
	api?: Parameters<typeof createRouterTelemetry>[1],
): PlanRuntime {
	const telemetry = createRouterTelemetry(telemetryOption, api);
	const options = resolvePlanCache(option);
	if (!options)
		return {
			options,
			cache: undefined,
			hot: undefined,
			telemetry,
			budgetMs: 0,
			lookup: () => Promise.reject(new Error('The plan cache is off.')),
			explain: (target, input) => explain(undefined, target, input),
			warm: async () => ({ planned: 0 }),
			coldStart: async () => ({ planned: 0 }),
		};
	const cache = createPlanCache(options);
	const ctx: PlanContext = {
		options,
		cache,
		hot: createHotTracker(cache),
		pending: new Map(),
		tail: Promise.resolve(),
	};
	return {
		options,
		cache,
		hot: ctx.hot,
		telemetry,
		budgetMs: options.warmup ? options.warmup.budgetMs : 0,
		lookup: (target, document, name) => lookup(ctx, target, document, name),
		explain: (target, input) => explain(ctx, target, input),
		warm: (target) => warm(ctx, target),
		coldStart: (target) => coldStart(ctx, target),
	};
}
