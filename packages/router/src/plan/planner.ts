import { type DocumentNode, getOperationAST, parse } from 'graphql';
import type { RouterTelemetry } from '../telemetry';
import { createPlanCache, type PlanCache } from './cache';
import { checked, type DryOptions, dryPlan, type PlanTarget } from './dry';
import { createHotTracker, type HotTracker } from './hot';
import { normalize, planKey } from './key';
import {
	type PlanCacheOptions,
	type ResolvedPlanCache,
	resolvePlanCache,
} from './options';
import type { PlanRecord, PlanStep } from './record';

/** What a warm-up did. */
export interface WarmResult {
	/** How many documents were planned again. */
	readonly planned: number;
}

/** What a plan lookup found. */
export interface Lookup {
	readonly key: string;
	/** The cached plan, `undefined` for a miss. */
	readonly steps: readonly PlanStep[] | undefined;
}

/** The plan cache and what works on it, shared by the generations of one router. */
export interface PlanRuntime {
	/** The checked `planCache` option; `undefined` when it is `false`. */
	readonly options: ResolvedPlanCache | undefined;
	readonly cache: PlanCache | undefined;
	readonly hot: HotTracker | undefined;
	readonly telemetry: RouterTelemetry | undefined;
	/** Counts the document, reads its plan and, for a miss, plans it in the background. */
	lookup(
		target: PlanTarget,
		document: DocumentNode,
		operationName: string | null,
	): Promise<Lookup>;
	/** The plan of a document, without fetching anything. */
	explain(
		target: PlanTarget,
		source: string | DocumentNode,
		options?: DryOptions,
	): Promise<PlanRecord>;
	/** Plans the hottest documents again on `target`, within the warm-up's budget. */
	warm(target: PlanTarget): Promise<WarmResult>;
	/** Learns the hot list the store holds, then warms `target`. */
	coldStart(target: PlanTarget): Promise<WarmResult>;
	/** The most the warm-up lets a swap wait; 0 when there is no warm-up. */
	readonly budgetMs: number;
}

/** Creates the runtime of a router from its `planCache` option. */
export function createPlanRuntime(
	option: false | PlanCacheOptions | undefined,
	telemetry: RouterTelemetry | undefined,
): PlanRuntime {
	const options = resolvePlanCache(option);
	const cache = options && createPlanCache(options);
	const hot = cache && createHotTracker(cache);
	const inflight = new Map<string, Promise<void>>();
	let tail: Promise<unknown> = Promise.resolve();
	const plan = async (
		target: PlanTarget,
		document: DocumentNode,
		operationName: string | null,
		key: string,
	): Promise<void> => {
		const record = await dryPlan(target, document, {
			operationName: operationName ?? undefined,
		});
		await cache?.set(key, record.steps);
	};
	/** Plans one at a time, in the background: a miss never competes with itself. */
	const schedule = (
		target: PlanTarget,
		document: DocumentNode,
		operationName: string | null,
		key: string,
	) => {
		if (inflight.has(key)) return;
		const run = tail
			.then(() => plan(target, document, operationName, key))
			.catch(() => {})
			.finally(() => inflight.delete(key));
		inflight.set(key, run);
		tail = run;
	};
	const warm = async (target: PlanTarget): Promise<WarmResult> => {
		if (!hot || !cache || !options?.warmup) return { planned: 0 };
		const deadline = Date.now() + options.warmup.budgetMs;
		void hot.flush();
		let planned = 0;
		for (const entry of hot.top(options.warmup.top)) {
			if (Date.now() >= deadline) break;
			try {
				const document = checked(target.schema, parse(entry.text));
				await plan(
					target,
					document,
					entry.operationName,
					planKey(target.id, entry.text, entry.operationName),
				);
				planned += 1;
			} catch {
				// A document the new supergraph no longer accepts is not planned.
			}
		}
		return { planned };
	};
	return {
		options,
		cache,
		hot,
		telemetry,
		budgetMs: options?.warmup ? options.warmup.budgetMs : 0,
		warm,
		async coldStart(target) {
			await hot?.load();
			return warm(target);
		},
		async lookup(target, document, operationName) {
			const text = normalize(document);
			const key = planKey(target.id, text, operationName);
			hot?.touch(text, operationName);
			const steps = await cache?.get(key);
			if (cache && !steps) schedule(target, document, operationName, key);
			return { key, steps };
		},
		async explain(target, source, given = {}) {
			const document = checked(target.schema, source);
			const operation = getOperationAST(document, given.operationName);
			const operationName = operation?.name?.value ?? null;
			const useCache = cache && given.variables === undefined;
			const key = planKey(target.id, normalize(document), operationName);
			const hit = useCache ? await cache.get(key) : undefined;
			if (hit)
				return {
					supergraph: target.id,
					operationName,
					cache: 'hit',
					steps: hit,
					fetches: [],
				};
			const record = await dryPlan(target, document, given);
			if (useCache) await cache.set(key, record.steps);
			return { ...record, cache: useCache ? 'miss' : 'off' };
		},
	};
}
