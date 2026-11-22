import type { Empty } from '@softistx/graxia';
import type { RouterPlugin } from './types';

/**
 * Defines a router plugin: a graxia plugin (every hook of `definePlugin`)
 * with the five phases of a router (`onSupergraph`, `onPlan`,
 * `onSubgraphRequest`, `onSubgraphResponse`, `onSubgraphError`). The two
 * forms are `definePlugin`'s:
 *
 * - **Direct**, `defineRouterPlugin({ ... })`, for a plugin that requires
 *   nothing from the context.
 * - **Curried**, `defineRouterPlugin<In>()({ ... })`, for a plugin that
 *   requires `In` from the context.
 *
 * @example
 * const tracing = defineRouterPlugin({
 *   name: "tracing",
 *   onSubgraphRequest({ headers, state }) {
 *     headers.set("traceparent", state.require(traceKey));
 *   },
 * });
 *
 * The direct form takes no type argument: use the curried form to name the
 * required context.
 */
export function defineRouterPlugin<
	_NoTypeArgument extends never = never,
	Added extends object = Empty,
	const Name extends string = string,
>(plugin: RouterPlugin<Empty, Added, Name>): RouterPlugin<Empty, Added, Name>;
export function defineRouterPlugin<In = Empty>(): <
	Added extends object = Empty,
	const Name extends string = string,
>(
	plugin: RouterPlugin<In, Added, Name>,
) => RouterPlugin<In, Added, Name>;
export function defineRouterPlugin(
	plugin?: RouterPlugin<unknown, object, string>,
) {
	return plugin === undefined
		? (p: RouterPlugin<unknown, object, string>) => p
		: plugin;
}
