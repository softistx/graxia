import {
	createGraxia,
	type Graxia,
	type GraxiaOptions,
} from '@softistx/graxia';
import type { GraphQLSchema } from 'graphql';
import { ROUTER_PLUGINS } from './critical';
import type { Signer } from './executor/call';
import type { RouterOptions } from './options';
import { type RouterSubgraph, stitchSupergraph } from './stitch';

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
	readonly graxia: Graxia<HostCtx>;
}

/**
 * Builds the generation of a supergraph (the one given, or the one composed
 * at start); the edge options go to `createGraxia` unchanged, the router's
 * own plugins as its `internalPlugins`.
 */
export function createGeneration<HostCtx extends object>(
	options: AnyRouterOptions<HostCtx> & { supergraph: string },
	exposeErrors: boolean,
	sign?: Signer,
): Generation<HostCtx> {
	const {
		supergraph,
		subgraphs: _subgraphs,
		subgraphTimeoutMs: _timeout,
		forwardSubgraphErrors: _forward,
		keys: _keys,
		...edge
	} = options;
	const stitched = stitchSupergraph({ ...options, sign }, exposeErrors);
	// The curried form keeps the host type; `createRouter` has checked the plugins' context.
	const graxia = createGraxia<HostCtx>()({
		...edge,
		internalPlugins: ROUTER_PLUGINS,
		schema: stitched.schema,
	});
	return {
		id: new Bun.CryptoHasher('sha256').update(supergraph).digest('hex'),
		schema: stitched.schema,
		subgraphs: stitched.subgraphs,
		graxia,
	};
}
