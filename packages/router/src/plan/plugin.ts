import { definePlugin, type GraxiaPlugin } from '@softistx/graxia';
import { getOperationAST } from 'graphql';
import { ATTR, SPAN } from '../telemetry';
import { PLAN_SPAN } from './calls';
import type { PlanTarget } from './dry';
import type { PlanRuntime } from './planner';
import { openRecorder } from './record';

/**
 * The plan of each operation of one generation: opens its record (the steps
 * and calls the executors add to it), reads its plan from the plan cache
 * (a miss plans it in the background) and wraps its execution in the
 * `graphql.router.plan` span. An internal plugin of the router.
 */
export function planPlugin(
	runtime: PlanRuntime,
	target: PlanTarget,
): GraxiaPlugin<any, any> {
	return definePlugin({
		name: 'router:plan',
		async onExecute({ args, state, executeFn, setExecuteFn }) {
			const operationName =
				getOperationAST(args.document, args.operationName)?.name?.value ?? null;
			const recorder = openRecorder(state, target.id, operationName);
			const span = runtime.telemetry?.start(SPAN.plan, {
				kind: 'internal',
				attributes: {
					[ATTR.planGeneration]: target.id,
					...(operationName ? { [ATTR.operationName]: operationName } : {}),
				},
			});
			let started = false;
			if (runtime.cache) {
				const found = await runtime.lookup(
					target,
					args.document,
					operationName,
				);
				recorder.cache = found.steps ? 'hit' : 'miss';
				recorder.planned = found.steps;
				// The store answers in the background: the request does not wait for it.
				// An answer that comes once execution has started is not written: the
				// record and the span keep what the first call saw.
				void found.shared?.then((steps) => {
					if (!steps || started) return;
					recorder.cache = 'hit';
					recorder.planned = steps;
					span?.attribute(ATTR.planCache, 'hit');
				});
			}
			span?.attribute(ATTR.planCache, recorder.cache);
			if (span) state.set(PLAN_SPAN, span);
			setExecuteFn(async (execArgs) => {
				started = true;
				if (!span) return executeFn(execArgs);
				try {
					return await span.run(() => executeFn(execArgs));
				} catch (error) {
					span.fail(error);
					throw error;
				} finally {
					span.attribute(ATTR.planSteps, recorder.snapshot().steps.length);
					span.end();
				}
			});
		},
	});
}
