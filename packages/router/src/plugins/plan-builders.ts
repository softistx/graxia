import type { FieldNode, GraphQLSchema } from 'graphql';
import type { PhaseHooks } from './engine';
import { runPlanStep } from './plan';
import { dryOf, stateOf } from './state';

type PlanHooks = PhaseHooks['onPlan'];

/** What the router reads of stitching's plan of a merged type: `@graphql-tools/stitch`'s `MergedTypeInfo`. */
interface MergedType {
	delegationPlanBuilder?: unknown;
	/** The resolver that fetches the type's objects from one subschema, by subschema. */
	resolvers?: unknown;
}

/** What the plan builders remember of one operation. */
interface Operation {
	/**
	 * The entity steps met so far, by the client's field, then by type and
	 * source: what `onPlan` threw for the step, or `undefined` for a step that
	 * went through or fetches nothing.
	 */
	readonly steps: WeakMap<FieldNode, Map<string, Error | undefined>>;
	/** The selection sets of the plans of a failed step, with what `onPlan` threw. */
	readonly failed: WeakMap<object, Error>;
}

/** The selection sets a delegation plan fetches, by subschema, stage after stage. */
function* fetchesOf(plan: unknown): Generator<[unknown, unknown]> {
	if (!Array.isArray(plan)) return;
	for (const stage of plan) if (stage instanceof Map) yield* stage;
}

/** The names of the subschemas a delegation plan fetches, in order, each once. */
function targetsOf(plan: unknown, nameOf: (graph: string) => string): string[] {
	const names = new Set<string>();
	for (const [subschema] of fetchesOf(plan)) {
		const name = (subschema as { name?: unknown } | null)?.name;
		if (typeof name === 'string') names.add(nameOf(name));
	}
	return [...names];
}

/** Makes every fetch of `plan` answer `error` in `operation` instead of calling its subgraph. */
function failPlan(operation: Operation, plan: unknown, error: Error): void {
	for (const [, selectionSet] of fetchesOf(plan))
		if (typeof selectionSet === 'object' && selectionSet !== null)
			operation.failed.set(selectionSet, error);
}

/** What a hook threw, as the error the fields of its step answer. */
function asError(thrown: unknown): Error {
	return thrown instanceof Error
		? thrown
		: new Error(
				'A router plugin threw a value that is not an error in onPlan.',
				{
					cause: thrown,
				},
			);
}

/** The merged types of a stitched schema, by name, as stitching records them. */
type MergedTypes = Record<string, MergedType | undefined>;

const STITCHING_INFO_CHANGED =
	"graxia-router: the stitched schema has no readable extensions.stitchingInfo.mergedTypes, so entity steps are not reported to onPlan (and `explain` plans lack them). @graphql-tools/stitch's internals changed: update @softistx/graxia-router, or report it.";

/**
 * Reads the merged types out of `schema.extensions.stitchingInfo`. When it is
 * missing or has another shape, `warn` is told once (this call is once per
 * stitched schema) and nothing is returned.
 */
function mergedTypesOf(
	schema: GraphQLSchema,
	warn: (message: string) => void,
): MergedTypes | undefined {
	const info = schema.extensions?.['stitchingInfo'] as
		| { mergedTypes?: MergedTypes }
		| undefined;
	const mergedTypes = info?.mergedTypes;
	if (typeof mergedTypes !== 'object' || !mergedTypes) {
		warn(STITCHING_INFO_CHANGED);
		return undefined;
	}
	return mergedTypes;
}

/**
 * Makes the entity steps of a stitched schema visible to `onPlan`: wraps the
 * delegation plan builder of each merged type, which stitching calls for
 * every object a subgraph returned whose type other subgraphs complete. A
 * step is reported once per operation, client field, type and source
 * subgraph, and only when it fetches something. It is recorded in the
 * operation's plan record whether or not a hook is there.
 *
 * A builder never throws what a hook threw: stitching calls it once per
 * object, and not always from where a throw is caught. The error is kept
 * for the step instead, and the resolvers of the merged type, wrapped too,
 * answer it for every object of the step in place of the fetch.
 *
 * The builders and resolvers are internals of `@graphql-tools/stitch`, which
 * floats on its caret range (only `@graphql-tools/federation` is exact): a
 * type that does not have them where they are read is left as it is, and its
 * entity steps are then not reported. A schema whose `stitchingInfo` cannot
 * be read at all is told to `warn`, once.
 *
 * @param nameOf The subgraph's name from the name stitching gives its subschema (the `join__Graph` value).
 * @param warn Told once when the stitching internals are not where they are read.
 */
export function wrapPlanBuilders(
	schema: GraphQLSchema,
	hooks: PlanHooks,
	nameOf: (graph: string) => string,
	warn: (message: string) => void = () => {},
): void {
	const mergedTypes = mergedTypesOf(schema, warn);
	if (!mergedTypes) return;
	const operations = new WeakMap<object, Operation>();
	for (const [typeName, merged] of Object.entries(mergedTypes))
		wrapMergedType(typeName, merged, { hooks, nameOf, operations });
}

/** What wrapping the builders of every merged type shares. */
interface Wrapping {
	readonly hooks: PlanHooks;
	readonly nameOf: (graph: string) => string;
	/** What the plan builders remember, by the operation's context. */
	readonly operations: WeakMap<object, Operation>;
}

/** Makes the resolvers of a merged type answer the error `onPlan` threw for their step, in place of the fetch. */
function guardResolvers(
	resolvers: Map<unknown, unknown>,
	operations: WeakMap<object, Operation>,
): void {
	for (const [subschema, resolve] of resolvers) {
		if (typeof resolve !== 'function') continue;
		// (object, context, info, subschema, selectionSet, …)
		resolvers.set(subschema, (...args: unknown[]): unknown => {
			const [, context, , , selectionSet] = args;
			const operation =
				typeof context === 'object' && context !== null
					? operations.get(context)
					: undefined;
			const error =
				typeof selectionSet === 'object' && selectionSet !== null
					? operation?.failed.get(selectionSet)
					: undefined;
			// Returned, as stitching's own resolvers answer a failed fetch: nothing rejects.
			return error ?? resolve(...args);
		});
	}
}

/** What the plan builder of one merged type reports for one call. */
interface Step {
	readonly typeName: string;
	readonly plan: unknown;
	/** The builder's arguments: (`_`, source subschema, `_`, `_`, field nodes, context, ...). */
	readonly args: readonly unknown[];
}

/** Reports one entity step to `onPlan` once per operation, client field, type and source; a failure fails the plan's fetches. */
function reportStep(
	{ typeName, plan, args }: Step,
	{ hooks, nameOf, operations }: Wrapping,
): void {
	const [, source, , , fieldNodes, context] = args;
	const state = stateOf(context);
	const first = Array.isArray(fieldNodes)
		? (fieldNodes[0] as FieldNode | undefined)
		: undefined;
	const graph = (source as { name?: unknown } | null)?.name;
	if (!state || !first || typeof graph !== 'string') return;
	let operation = operations.get(context as object);
	if (!operation) {
		operation = { steps: new WeakMap(), failed: new WeakMap() };
		operations.set(context as object, operation);
	}
	let steps = operation.steps.get(first);
	if (!steps) {
		steps = new Map();
		operation.steps.set(first, steps);
	}
	const key = `${typeName}\n${graph}`;
	if (steps.has(key)) {
		const error = steps.get(key);
		if (error) failPlan(operation, plan, error);
		return;
	}
	let error: Error | undefined;
	const subgraphs = targetsOf(plan, nameOf);
	if (subgraphs.length > 0) {
		try {
			// A dry run plans for `explain` and the warm-up: the host's hooks are not run for it.
			runPlanStep(
				dryOf(context) ? [] : hooks,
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
		} catch (thrown) {
			error = asError(thrown);
			failPlan(operation, plan, error);
		}
	}
	steps.set(key, error);
}

/** Wraps the resolvers and the plan builder of one merged type; a type without them is left as it is. */
function wrapMergedType(
	typeName: string,
	merged: MergedType | undefined,
	wrapping: Wrapping,
): void {
	const inner = merged?.delegationPlanBuilder;
	const resolvers = merged?.resolvers;
	if (!merged || typeof inner !== 'function' || !(resolvers instanceof Map))
		return;
	guardResolvers(resolvers, wrapping.operations);
	merged.delegationPlanBuilder = (...args: unknown[]): unknown => {
		const plan: unknown = inner(...args);
		reportStep({ typeName, plan, args }, wrapping);
		return plan;
	};
}
