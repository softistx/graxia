import {
	definePlugin,
	GraxiaConfigError,
	type RequestState,
} from '@softistx/graxia';
import type { GraphQLSchema } from 'graphql';

/** Where the operation's state rides in its context; a symbol, so no resolver or plugin meets it by name. */
const STATE = Symbol('graxia.router.state');

/** Where a dry run's marker rides in its context: the executors answer from it and call no subgraph. */
const DRY = Symbol('graxia.router.dry');

/** What a dry run answers its subgraph calls with: the schema its mock responses are shaped by. */
export interface DryRun {
	readonly schema: GraphQLSchema;
}

/** The context of a dry run: the state the plan is recorded in, and the marker that stops every subgraph call. */
export function dryContext(state: RequestState, dry: DryRun): object {
	return { [STATE]: state, [DRY]: dry };
}

/** The dry run `context` belongs to, or `undefined` for a real operation. */
export function dryOf(context: unknown): DryRun | undefined {
	if (typeof context !== 'object' || context === null) return undefined;
	return (context as { [DRY]?: DryRun })[DRY];
}

/**
 * Puts the operation's state in its context, where the executors and the
 * plan builder read it: the stitched schema hands them the context and
 * nothing else of the request. An internal plugin of the router, always
 * added: the plan record is kept for every operation.
 */
export const carryState = definePlugin({
	name: 'router:state',
	onContext: ({ state }) => ({ [STATE]: state }),
});

/** The state {@link carryState} put in `context`, or `undefined` when the context is not the operation's. */
export function stateOf(context: unknown): RequestState | undefined {
	if (typeof context !== 'object' || context === null) return undefined;
	return (context as { [STATE]?: RequestState })[STATE];
}

/** The state of the operation `context` belongs to; throws a `GraxiaConfigError` when the context is not the operation's. */
export function requireState(context: unknown): RequestState {
	const state = stateOf(context);
	if (state) return state;
	throw new GraxiaConfigError(
		'A subgraph call was made without the context of its operation, so the router cannot forward its headers or run its plugins. A plugin that replaces the execute function must pass on the contextValue it was given.',
	);
}
