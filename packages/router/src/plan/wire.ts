import type { PlanTarget } from './dry';
import type { PlanRuntime } from './planner';

/** What a swap is given of the plan runtime: its warm-up and the most a swap waits for it. */
export function swapWarm(plan: PlanRuntime) {
	return {
		warm: plan.budgetMs > 0 ? (next: PlanTarget) => plan.warm(next) : undefined,
		warmBudgetMs: plan.budgetMs,
	};
}

/** After a cold start the hot list of the store is learned and planned again, in the background. */
export function warmOnStart<Active extends { generation: PlanTarget }>(
	plan: PlanRuntime,
	active: Active,
): Active {
	if (plan.budgetMs > 0) void plan.coldStart(active.generation).catch(() => {});
	return active;
}
