import {
	createGraxia,
	type Graxia,
	type GraxiaOptions,
} from '@softistx/graxia';
import type { GraphQLSchema } from 'graphql';
import { routerPlugins } from './critical';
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

/** Builds the generation of a supergraph; the edge options go to `createGraxia` unchanged, the router's own plugins after the host's. */
export function createGeneration<HostCtx extends object>(
	options: AnyRouterOptions<HostCtx>,
	exposeErrors: boolean,
): Generation<HostCtx> {
	const {
		supergraph,
		subgraphs: _subgraphs,
		subgraphTimeoutMs: _timeout,
		forwardSubgraphErrors: _forward,
		...edge
	} = options;
	const stitched = stitchSupergraph(options, exposeErrors);
	// The curried form keeps the host type; `createRouter` has checked the plugins' context.
	const graxia = createGraxia<HostCtx>()({
		...edge,
		plugins: routerPlugins(edge.plugins),
		schema: stitched.schema,
	});
	return {
		id: new Bun.CryptoHasher('sha256').update(supergraph).digest('hex'),
		schema: stitched.schema,
		subgraphs: stitched.subgraphs,
		graxia,
	};
}
