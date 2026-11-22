import { type GraxiaPlugin, sortByEnforce } from '@softistx/graxia';
import type { RouterPhase, RouterPlugin } from './types';

/** A phase hook of one plugin, bound to it. */
export interface PhaseHook<Phase extends RouterPhase> {
	/** The plugin's name. */
	readonly plugin: string;
	readonly run: NonNullable<RouterPlugin<any, any>[Phase]>;
}

/** The hooks of each phase, in execution order. */
export type PhaseHooks = {
	readonly [Phase in RouterPhase]: readonly PhaseHook<Phase>[];
};

/** The router phases of a plugin list: who hooks what, in which order. */
export interface RouterPluginEngine {
	readonly hooks: PhaseHooks;
	/** Whether a plugin hooks a phase of an operation. The operation's state is carried to the executors whatever its value: the plan record needs it. */
	readonly perOperation: boolean;
	/** Whether a plugin hooks a phase around a subgraph call. */
	readonly perCall: boolean;
	/** The router's built-ins: each generation runs their core hooks as internal plugins. */
	readonly internal: readonly RouterPlugin<any, any>[];
}

/**
 * The router's own plugins around the host's: `first` runs before every host
 * plugin, `last` after every one, whatever `enforce` a host plugin has.
 */
export interface BuiltIns {
	readonly first?: readonly RouterPlugin<any, any>[];
	readonly last?: readonly RouterPlugin<any, any>[];
}

/** An engine with no hook: what a router without router plugins runs. */
export const NO_PHASES: RouterPluginEngine = createRouterPluginEngine([]);

/**
 * Reads the router phases of `plugins` (the host's list: a plain graxia
 * plugin hooks none). The order is core's: `enforce: 'pre'` first, then the
 * others, then `'post'`, declaration order inside a group. The built-ins
 * are not sorted with them: a host plugin cannot run before `first` or
 * after `last`.
 */
export function createRouterPluginEngine(
	plugins: readonly GraxiaPlugin<any, any>[],
	{ first = [], last = [] }: BuiltIns = {},
): RouterPluginEngine {
	const ordered: readonly RouterPlugin<any, any>[] = [
		...first,
		...sortByEnforce(plugins),
		...last,
	];
	const hooksOf = <Phase extends RouterPhase>(
		phase: Phase,
	): PhaseHook<Phase>[] =>
		ordered.flatMap((plugin) => {
			const fn = plugin[phase] as PhaseHook<Phase>['run'] | undefined;
			return typeof fn === 'function'
				? [{ plugin: plugin.name, run: fn.bind(plugin) as typeof fn }]
				: [];
		});
	const hooks: PhaseHooks = {
		onSupergraph: hooksOf('onSupergraph'),
		onPlan: hooksOf('onPlan'),
		onSubgraphRequest: hooksOf('onSubgraphRequest'),
		onSubgraphResponse: hooksOf('onSubgraphResponse'),
		onSubgraphError: hooksOf('onSubgraphError'),
	};
	const perCall =
		hooks.onSubgraphRequest.length > 0 ||
		hooks.onSubgraphResponse.length > 0 ||
		hooks.onSubgraphError.length > 0;
	return {
		hooks,
		perCall,
		perOperation: perCall || hooks.onPlan.length > 0,
		internal: [...first, ...last],
	};
}
