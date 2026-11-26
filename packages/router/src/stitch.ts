import { getStitchedSchemaFromSupergraphSdl } from '@graphql-tools/federation';
import { GraxiaConfigError, withIncrementalDirectives } from '@softistx/graxia';
import {
	type ConstDirectiveNode,
	type DocumentNode,
	type GraphQLSchema,
	Kind,
	parse,
} from 'graphql';
import type { SubgraphExecutor } from './executor/executor';
import { createHttpExecutor } from './executor/http';
import { createInProcessExecutor } from './executor/in-process';
import { guardResolvers } from './forward';
import type { ForwardSubgraphErrors } from './options';
import type { RouterPluginEngine } from './plugins/engine';
import { wrapPlanBuilders } from './plugins/plan-builders';
import {
	type RouterSubgraph,
	resolveSubgraphs,
	type SubgraphOptions,
	shown,
} from './resolve';
import {
	assertPropagateSubgraphs,
	type Propagation,
} from './security/propagate';

export type { RouterSubgraph } from './resolve';

/** What {@link stitchSupergraph} reads of the router's options. */
export interface StitchOptions extends SubgraphOptions {
	/** The supergraph SDL: the one given, or the one composed at start. */
	readonly supergraph: string;
	readonly forwardSubgraphErrors?: ForwardSubgraphErrors | undefined;
	/** The checked `propagate` option: its `perSubgraph` names are checked against the supergraph. */
	readonly propagation?: Propagation | undefined;
	/** The router phases: the host's plugins between the router's built-ins. */
	readonly phases?: RouterPluginEngine | undefined;
	/** Told once when the stitching internals the router reads have changed shape. */
	readonly onWarning?: ((message: string) => void) | undefined;
}

/** The public API schema and the subgraphs behind it. */
export interface Stitched {
	readonly schema: GraphQLSchema;
	readonly subgraphs: readonly RouterSubgraph[];
}

const NOT_A_SUPERGRAPH =
	'The supergraph option is not a supergraph: it has no join__Graph enum naming the subgraphs. Pass the supergraphSdl that composeSupergraph returns, not the schema of one subgraph.';

function parseSupergraph(sdl: string): DocumentNode {
	if (typeof sdl !== 'string' || sdl.trim() === '')
		throw new GraxiaConfigError(
			'createRouter needs the supergraph option: the supergraph SDL, as a string.',
		);
	try {
		return parse(sdl, { noLocation: true });
	} catch (error) {
		throw new GraxiaConfigError(
			`The supergraph option is not valid GraphQL SDL: ${(error as Error).message}`,
			{ cause: error },
		);
	}
}

function stringArg(directive: ConstDirectiveNode, name: string): string {
	const value = directive.arguments?.find(
		(arg) => arg.name.value === name,
	)?.value;
	return value?.kind === Kind.STRING ? value.value : '';
}

/** The subgraphs of a supergraph, keyed by their `join__Graph` enum value: `USERS` to `{ name: 'users', url }`. */
function readJoinGraphs(
	document: DocumentNode,
): Map<string, { name: string; url: string }> {
	const graphs = new Map<string, { name: string; url: string }>();
	for (const definition of document.definitions) {
		if (definition.kind !== Kind.ENUM_TYPE_DEFINITION) continue;
		if (definition.name.value !== 'join__Graph') continue;
		for (const value of definition.values ?? []) {
			const graph = value.directives?.find(
				(directive) => directive.name.value === 'join__graph',
			);
			if (!graph) continue;
			const name = stringArg(graph, 'name');
			if (name === '')
				throw new GraxiaConfigError(
					`The supergraph names no subgraph for ${value.name.value}: its @join__graph has no name. Compose the supergraph again.`,
				);
			if ([...graphs.values()].some((other) => other.name === name))
				throw new GraxiaConfigError(
					`The supergraph has two subgraphs named ${JSON.stringify(name)}. Compose the supergraph again.`,
				);
			graphs.set(value.name.value, { name, url: stringArg(graph, 'url') });
		}
	}
	if (graphs.size === 0) throw new GraxiaConfigError(NOT_A_SUPERGRAPH);
	return graphs;
}

/** `coded` on a masked router and `verbatim` on an unmasked one (`maskErrors: false`), unless the option says otherwise. Throws a `GraxiaConfigError` for another value. */
export function forwardOf(
	value: ForwardSubgraphErrors | undefined,
	exposeErrors: boolean,
): ForwardSubgraphErrors {
	if (value === undefined) return exposeErrors ? 'verbatim' : 'coded';
	if (value === 'coded' || value === 'verbatim') return value;
	throw new GraxiaConfigError(
		`forwardSubgraphErrors must be 'coded' or 'verbatim'; got ${shown(value)}.`,
	);
}

/**
 * Builds the public API schema of a supergraph: each of its fields resolves
 * by calling the subgraph that owns it, entities batched per type and tick.
 * Throws a `GraxiaConfigError` for a supergraph or an option it cannot use.
 */
export function stitchSupergraph(
	options: StitchOptions,
	exposeErrors: boolean,
): Stitched {
	const document = parseSupergraph(options.supergraph);
	const graphs = readJoinGraphs(document);
	const subgraphs = resolveSubgraphs(graphs.values(), options);
	const forward = forwardOf(options.forwardSubgraphErrors, exposeErrors);
	if (options.propagation)
		assertPropagateSubgraphs(options.propagation, [...subgraphs.keys()]);
	// One executor per subgraph, whatever the number of subschemas stitching makes of it.
	const executors = new Map<string, SubgraphExecutor>();
	const executorOf = (subgraph: RouterSubgraph): SubgraphExecutor => {
		let executor = executors.get(subgraph.name);
		if (!executor) {
			const shared = {
				subgraph: subgraph.name,
				timeoutMs: subgraph.timeoutMs,
				maxResponseBytes: subgraph.maxResponseBytes,
				phases: options.phases,
				forward,
				exposeErrors,
			};
			executor = subgraph.app
				? createInProcessExecutor({ ...shared, app: subgraph.app })
				: createHttpExecutor({
						...shared,
						url: subgraph.url,
						subscriptions: subgraph.subscriptions,
					});
			executors.set(subgraph.name, executor);
		}
		return executor;
	};
	let schema: GraphQLSchema;
	try {
		schema = getStitchedSchemaFromSupergraphSdl({
			supergraphSdl: document,
			batch: true,
			onSubschemaConfig(config) {
				const name = graphs.get(config.name)?.name ?? config.name;
				const subgraph = subgraphs.get(name);
				if (!subgraph) throw new GraxiaConfigError(NOT_A_SUPERGRAPH);
				config.endpoint = subgraph.url;
				config.executor = executorOf(subgraph);
			},
		});
	} catch (error) {
		if (error instanceof GraxiaConfigError) throw error;
		throw new GraxiaConfigError(
			`The supergraph cannot be served: ${(error as Error).message}`,
			{ cause: error },
		);
	}
	guardResolvers(schema, exposeErrors);
	if (options.phases)
		wrapPlanBuilders(
			schema,
			options.phases.hooks.onPlan,
			(graph) => graphs.get(graph)?.name ?? graph,
			options.onWarning,
		);
	// The stitched schema lacks `@defer` and `@stream`; core's executor serves them.
	return {
		schema: withIncrementalDirectives(schema),
		subgraphs: [...subgraphs.values()],
	};
}
