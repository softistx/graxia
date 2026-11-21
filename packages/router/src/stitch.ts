import { getStitchedSchemaFromSupergraphSdl } from '@graphql-tools/federation';
import { GraxiaConfigError } from '@softistx/graxia';
import {
	type ConstDirectiveNode,
	type DocumentNode,
	type GraphQLSchema,
	Kind,
	parse,
} from 'graphql';
import { createHttpExecutor, type SubgraphExecutor } from './executor/http';
import { guardResolvers } from './forward';
import {
	DEFAULT_SUBGRAPH_TIMEOUT_MS,
	type ForwardSubgraphErrors,
	MAX_SUBGRAPH_TIMEOUT_MS,
	type RouterOwnOptions,
	type SubgraphOverride,
} from './options';

/** A subgraph the router calls. */
export interface RouterSubgraph {
	/** Its name, as composed. */
	readonly name: string;
	/** The endpoint the router calls: the supergraph's, or the override's. */
	readonly url: string;
	/** The timeout of one call, in milliseconds. */
	readonly timeoutMs: number;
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
function readSubgraphs(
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

const NOT_HTTP = 'the router calls subgraphs over http or https';

/** Why the router cannot call `url`, or `undefined` when it can. The url is quoted in the message, without its credentials. */
function urlProblem(url: string): string | undefined {
	if (!URL.canParse(url)) return `(${JSON.stringify(url)}): ${NOT_HTTP}`;
	const parsed = new URL(url);
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
		return `(${JSON.stringify(url)}): ${NOT_HTTP}`;
	if (parsed.username === '' && parsed.password === '') return undefined;
	parsed.username = '';
	parsed.password = '';
	return `(${JSON.stringify(parsed.href)}, credentials removed): a url must not carry a user name or a password`;
}

function timeoutOf(value: number | undefined, option: string): number {
	if (value === undefined) return DEFAULT_SUBGRAPH_TIMEOUT_MS;
	if (!Number.isInteger(value) || value < 1 || value > MAX_SUBGRAPH_TIMEOUT_MS)
		throw new GraxiaConfigError(
			`${option} must be a whole number of milliseconds from 1 to ${MAX_SUBGRAPH_TIMEOUT_MS}; got ${value}.`,
		);
	return value;
}

/** `coded` in production and `verbatim` elsewhere, unless the option says otherwise. */
function forwardOf(
	value: ForwardSubgraphErrors | undefined,
	exposeErrors: boolean,
): ForwardSubgraphErrors {
	if (value === undefined) return exposeErrors ? 'verbatim' : 'coded';
	if (value === 'coded' || value === 'verbatim') return value;
	throw new GraxiaConfigError(
		`forwardSubgraphErrors must be 'coded' or 'verbatim'; got ${JSON.stringify(value)}.`,
	);
}

/** Applies the `subgraphs` option to what the supergraph says, refusing what cannot be called. */
function resolveSubgraphs(
	composed: Iterable<{ name: string; url: string }>,
	options: RouterOwnOptions,
): Map<string, RouterSubgraph> {
	const overrides: Readonly<Record<string, SubgraphOverride>> =
		options.subgraphs ?? {};
	const fallback = timeoutOf(options.subgraphTimeoutMs, 'subgraphTimeoutMs');
	const resolved = new Map<string, RouterSubgraph>();
	for (const { name, url: composedUrl } of composed) {
		const override = overrides[name];
		const url = override?.url ?? composedUrl;
		const problem = urlProblem(url);
		if (problem)
			throw new GraxiaConfigError(
				`The ${name} subgraph has no usable url ${problem}. Give it one at composition, or in createRouter: subgraphs: { ${JSON.stringify(name)}: { url } }.`,
			);
		const timeoutMs =
			override?.timeoutMs === undefined
				? fallback
				: timeoutOf(override.timeoutMs, `subgraphs.${name}.timeoutMs`);
		resolved.set(name, { name, url, timeoutMs });
	}
	for (const name of Object.keys(overrides)) {
		if (resolved.has(name)) continue;
		throw new GraxiaConfigError(
			`The subgraphs option names ${JSON.stringify(name)}, which the supergraph does not have. Its subgraphs are: ${[...resolved.keys()].join(', ')}.`,
		);
	}
	return resolved;
}

/**
 * Builds the public API schema of a supergraph: each of its fields resolves
 * by calling the subgraph that owns it, entities batched per type and tick.
 * Throws a `GraxiaConfigError` for a supergraph or an option it cannot use.
 */
export function stitchSupergraph(
	options: RouterOwnOptions,
	exposeErrors: boolean,
): Stitched {
	const document = parseSupergraph(options.supergraph);
	const graphs = readSubgraphs(document);
	const subgraphs = resolveSubgraphs(graphs.values(), options);
	const forward = forwardOf(options.forwardSubgraphErrors, exposeErrors);
	// One executor per subgraph, whatever the number of subschemas stitching makes of it.
	const executors = new Map<string, SubgraphExecutor>();
	const executorOf = (subgraph: RouterSubgraph): SubgraphExecutor => {
		let executor = executors.get(subgraph.name);
		if (!executor) {
			executor = createHttpExecutor({
				...subgraph,
				subgraph: subgraph.name,
				forward,
				exposeErrors,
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
	guardResolvers(schema);
	return { schema, subgraphs: [...subgraphs.values()] };
}
