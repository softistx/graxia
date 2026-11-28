import {
	createGraxia,
	type Graxia,
	type GraxiaOptions,
} from '@softistx/graxia';
import type { GraphQLSchema } from 'graphql';
import { ROUTER_PLUGINS } from './critical';
import { explainPlugin } from './dev/explain';
import type { RouterOptions } from './options';
import type { PlanRuntime } from './plan/planner';
import { planPlugin } from './plan/plugin';
import { NO_PHASES, type RouterPluginEngine } from './plugins/engine';
import { carryState } from './plugins/state';
import { supergraphPlugins } from './plugins/supergraph';
import type { SupergraphInfo } from './plugins/types';
import type { Propagation } from './security/propagate';
import { forwardOf, type RouterSubgraph, stitchSupergraph } from './stitch';
import { strayReports } from './stray-report';
import { routerRefusalFix } from './subscription-fix';
import { warnerOf } from './warn';

/** The options of a router once `createRouter` has checked them: the plugin list as a plain list. */
export type AnyRouterOptions<HostCtx extends object> = RouterOptions<
	HostCtx,
	NonNullable<GraxiaOptions['plugins']>
>;

/**
 * One supergraph being served: its schema, its subgraphs and the graxia
 * instance that runs core's whole pipeline over them.
 */
export interface Generation<HostCtx extends object> {
	/** The SHA-256 of the supergraph SDL in hexadecimal, as `composeSupergraph` returns it. */
	readonly id: string;
	/** The public API schema. */
	readonly schema: GraphQLSchema;
	readonly subgraphs: readonly RouterSubgraph[];
	/** What `onSupergraph` was told of it, and will be told as `previous` of the next one. */
	readonly info: SupergraphInfo;
	readonly graxia: Graxia<HostCtx>;
}

/** What a generation takes from the router it belongs to. */
export interface GenerationParts {
	/** The router phases: the host's plugins between the router's built-ins; none by default. */
	readonly phases?: RouterPluginEngine | undefined;
	/** The checked `propagate` option. */
	readonly propagation?: Propagation | undefined;
	/** The host's plugins as this generation runs them (see `createPluginLifecycle`); the `plugins` option by default. */
	readonly plugins?: NonNullable<GraxiaOptions['plugins']> | undefined;
	/** The supergraph this one replaces. */
	readonly previous?: SupergraphInfo | undefined;
	/** The plan cache the router shares between its generations. */
	readonly plan?: PlanRuntime | undefined;
}

/** The id of a supergraph: the SHA-256 of its SDL in hexadecimal, as `composeSupergraph` returns it. */
export function supergraphId(sdl: string): string {
	return new Bun.CryptoHasher('sha256').update(sdl).digest('hex');
}

/** The options `createRouter` hands to `createGraxia` unchanged: everything but the router's own. */
export function edgeOptions<HostCtx extends object>(
	options: AnyRouterOptions<HostCtx>,
) {
	const {
		supergraph: _supergraph,
		subgraphs: _subgraphs,
		subgraphTimeoutMs: _timeout,
		subgraphMaxResponseBytes: _maxBytes,
		forwardSubgraphErrors: _forward,
		keys: _keys,
		signing: _signing,
		propagate: _propagate,
		planCache: _planCache,
		explain: _explain,
		health: _health,
		reload: _reload,
		...edge
	} = options;
	return edge;
}

/**
 * Builds the generation of a supergraph (the one given, or the one composed
 * at start); the edge options go to `createGraxia` unchanged, the router's
 * own plugins as its `internalPlugins`: the critical-error rule, the
 * operation's state for the executors and its plan record, the plan cache's
 * plugin, the built-ins of the phases, and the `onSupergraph` hooks.
 */
export function createGeneration<HostCtx extends object>(
	options: AnyRouterOptions<HostCtx> & { supergraph: string },
	exposeErrors: boolean,
	parts: GenerationParts = {},
): Generation<HostCtx> {
	const { supergraph, explain, forwardSubgraphErrors: _forward } = options;
	const edge = edgeOptions(options);
	const phases = parts.phases ?? NO_PHASES;
	const stitched = stitchSupergraph(
		{
			...options,
			propagation: parts.propagation,
			phases,
			onWarning: warnerOf(options.onUnexpected),
		},
		exposeErrors,
	);
	const info: SupergraphInfo = {
		id: supergraphId(supergraph),
		sdl: supergraph,
		schema: stitched.schema,
		subgraphs: stitched.subgraphs.map(({ name, url }) => ({ name, url })),
	};
	const { previous } = parts;
	// The curried form keeps the host type; `createRouter` has checked the plugins' context.
	const graxia = createGraxia<HostCtx>()({
		...edge,
		subscriptions: {
			...edge.subscriptions,
			refusalFix: edge.subscriptions?.refusalFix ?? routerRefusalFix,
		},
		...(parts.plugins ? { plugins: parts.plugins } : {}),
		internalPlugins: [
			...ROUTER_PLUGINS,
			strayReports(options.onUnexpected),
			carryState,
			...(parts.plan
				? [planPlugin(parts.plan, { id: info.id, schema: stitched.schema })]
				: []),
			...(explain && exposeErrors
				? [explainPlugin(forwardOf(_forward, exposeErrors))]
				: []),
			...phases.internal,
			...supergraphPlugins(
				phases.hooks.onSupergraph,
				previous ? { ...info, previous } : info,
			),
		],
		schema: stitched.schema,
	});
	return {
		id: info.id,
		schema: stitched.schema,
		subgraphs: stitched.subgraphs,
		info,
		graxia,
	};
}
