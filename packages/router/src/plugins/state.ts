import {
	definePlugin,
	GraxiaConfigError,
	type RequestState,
} from '@softistx/graxia';

/** Where the operation's state rides in its context; a symbol, so no resolver or plugin meets it by name. */
const STATE = Symbol('graxia.router.state');

/**
 * Puts the operation's state in its context, where the executors and the
 * plan builder read it: the stitched schema hands them the context and
 * nothing else of the request. An internal plugin of the router, added only
 * when a plugin hooks a phase of an operation.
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
