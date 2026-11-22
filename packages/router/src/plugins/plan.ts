import { GraxiaConfigError } from '@softistx/graxia';
import { recorderOf } from '../plan/record';
import type { PhaseHooks } from './engine';
import type { OnPlanDone, OnPlanPayload } from './types';

type PlanHooks = PhaseHooks['onPlan'];

/**
 * Runs `onPlan` over one step, then the after-hooks in reverse order. The
 * hooks are synchronous: planning does not wait. What a hook throws is
 * thrown, once the after-hooks of the hooks before it ran.
 */
export function runPlanStep(
	hooks: PlanHooks,
	step: OnPlanPayload<unknown>,
	subgraphs: readonly string[],
): void {
	recorderOf(step.state)?.addStep(
		{
			kind: step.kind,
			typeName: step.typeName,
			subgraph: step.subgraph,
			fields: [...new Set(step.fieldNodes.map((node) => node.name.value))],
		},
		subgraphs,
	);
	const afters: ((done: OnPlanDone) => void)[] = [];
	let error: unknown;
	let failed = false;
	for (const hook of hooks) {
		try {
			const returned: unknown = hook.run(step as never);
			if (typeof returned === 'function')
				afters.push(returned as (done: OnPlanDone) => void);
			else if (returned instanceof Promise) {
				// Nothing awaits it: its rejection must not become an unhandled one.
				returned.catch(() => {});
				throw new GraxiaConfigError(
					`Plugin "${hook.plugin}" onPlan must be synchronous: it returned a promise. Planning does not wait for a hook; do the asynchronous work in onSubgraphRequest.`,
				);
			}
		} catch (thrown) {
			error = thrown;
			failed = true;
			break;
		}
	}
	for (let i = afters.length - 1; i >= 0; i--) {
		try {
			afters[i]?.({ subgraphs });
		} catch (thrown) {
			if (!failed) error = thrown;
			failed = true;
		}
	}
	if (failed) throw error;
}
