import { GraxiaConfigError } from '@softistx/graxia';
import type { FieldNode, GraphQLSchema } from 'graphql';
import type { PhaseHooks } from './engine';
import { stateOf } from './state';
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

/** What the router reads of stitching's plan of a merged type: `@graphql-tools/stitch`'s `MergedTypeInfo`. */
interface MergedType {
	delegationPlanBuilder?: unknown;
}

/** The steps already reported for one operation: by the client's field, then by type and source. */
type Reported = WeakMap<FieldNode, Set<string>>;

/** The names of the subschemas a delegation plan fetches, in order, each once. */
function targetsOf(plan: unknown, nameOf: (graph: string) => string): string[] {
	const names = new Set<string>();
	if (!Array.isArray(plan)) return [];
	for (const stage of plan) {
		if (!(stage instanceof Map)) continue;
		for (const subschema of stage.keys()) {
			const name = (subschema as { name?: unknown } | null)?.name;
			if (typeof name === 'string') names.add(nameOf(name));
		}
	}
	return [...names];
}

/**
 * Makes the entity steps of a stitched schema visible to `onPlan`: wraps the
 * delegation plan builder of each merged type, which stitching calls for
 * every object a subgraph returned whose type other subgraphs complete. A
 * step is reported once per operation, client field, type and source
 * subgraph, and only when it fetches something.
 *
 * The builders are internals of `@graphql-tools/stitch` (pinned): a schema
 * that does not have them where they are read is left as it is, and the
 * entity steps are then not reported.
 *
 * @param nameOf The subgraph's name from the name stitching gives its subschema (the `join__Graph` value).
 */
export function wrapPlanBuilders(
	schema: GraphQLSchema,
	hooks: PlanHooks,
	nameOf: (graph: string) => string,
): void {
	const info = schema.extensions?.['stitchingInfo'] as
		| { mergedTypes?: Record<string, MergedType | undefined> }
		| undefined;
	const mergedTypes = info?.mergedTypes;
	if (hooks.length === 0 || typeof mergedTypes !== 'object' || !mergedTypes)
		return;
	const operations = new WeakMap<object, Reported>();
	for (const [typeName, merged] of Object.entries(mergedTypes)) {
		const inner = merged?.delegationPlanBuilder;
		if (!merged || typeof inner !== 'function') continue;
		merged.delegationPlanBuilder = (...args: unknown[]): unknown => {
			const plan: unknown = inner(...args);
			const [, source, , , fieldNodes, context] = args;
			const state = stateOf(context);
			const first = Array.isArray(fieldNodes)
				? (fieldNodes[0] as FieldNode | undefined)
				: undefined;
			const graph = (source as { name?: unknown } | null)?.name;
			if (!state || !first || typeof graph !== 'string') return plan;
			const subgraphs = targetsOf(plan, nameOf);
			if (subgraphs.length === 0) return plan;
			let reported = operations.get(context as object);
			if (!reported) {
				reported = new WeakMap();
				operations.set(context as object, reported);
			}
			let steps = reported.get(first);
			if (!steps) {
				steps = new Set();
				reported.set(first, steps);
			}
			const key = `${typeName}\n${graph}`;
			if (steps.has(key)) return plan;
			steps.add(key);
			runPlanStep(
				hooks,
				{
					kind: 'entity',
					typeName,
					subgraph: nameOf(graph),
					fieldNodes: fieldNodes as readonly FieldNode[],
					context,
					state,
				},
				subgraphs,
			);
			return plan;
		};
	}
}
