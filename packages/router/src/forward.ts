import {
	defaultFieldResolver,
	type GraphQLFieldResolver,
	type GraphQLFormattedError,
	type GraphQLSchema,
	isIntrospectionType,
	isObjectType,
} from 'graphql';
import { SubgraphError } from './errors';
import type { ForwardSubgraphErrors } from './options';

/** Where a masked error carries the failure the router reports; a symbol, so it is never serialised. */
const HIDDEN = Symbol('graxia.router.hidden');

/** How the errors a subgraph returned are forwarded. */
export interface ForwardOptions {
	/** The subgraph's name, as composed. */
	readonly subgraph: string;
	readonly forward: ForwardSubgraphErrors;
	/** Whether `extensions.subgraph` is added to what is forwarded as is (off in production). */
	readonly exposeErrors: boolean;
}

/** The error the client reads in place of one the router does not forward, should it ever get past {@link guardResolvers}. */
function hide(
	error: GraphQLFormattedError,
	subgraph: string,
): GraphQLFormattedError {
	const hidden = new SubgraphError(
		'INTERNAL_SERVER_ERROR',
		subgraph,
		`The ${subgraph} subgraph returned an error the router does not forward: ${error.message}`,
		{ cause: error },
	);
	return {
		message: 'Unexpected error.',
		...(error.path ? { path: error.path } : {}),
		extensions: { code: 'INTERNAL_SERVER_ERROR', [HIDDEN]: hidden },
	};
}

/** Keeps of a coded error what a client may read: its message, path, code and fix. */
function reduce(
	error: GraphQLFormattedError,
	subgraph: string,
): GraphQLFormattedError {
	const code = error.extensions?.['code'];
	if (typeof code !== 'string' || code === 'INTERNAL_SERVER_ERROR')
		return hide(error, subgraph);
	const fix = error.extensions?.['fix'];
	return {
		message: error.message,
		...(error.path ? { path: error.path } : {}),
		extensions: { code, ...(typeof fix === 'string' ? { fix } : {}) },
	};
}

/** The errors of a subgraph's response, as the stitched schema may place them in the client's. */
export function forwardErrors(
	errors: readonly GraphQLFormattedError[],
	{ subgraph, forward, exposeErrors }: ForwardOptions,
): GraphQLFormattedError[] {
	if (forward === 'coded')
		return errors.map((error) => reduce(error, subgraph));
	if (!exposeErrors) return [...errors];
	return errors.map((error) => ({
		...error,
		extensions: { ...error.extensions, subgraph },
	}));
}

/**
 * What a field resolver hands graphql for `value`: the failure a hidden error
 * carries, in its place. A plain `Error`, so core masks it and reports it.
 */
function surface(value: unknown): unknown {
	// Stitching joins several errors of one null response; the first one says where.
	if (value instanceof AggregateError) return surface(value.errors[0]);
	if (value instanceof Error) {
		const { extensions } = value as { extensions?: Record<symbol, unknown> };
		return extensions?.[HIDDEN] ?? value;
	}
	if (Array.isArray(value) && value.some(needsSurface))
		return value.map(surface);
	return value;
}

function needsSurface(item: unknown): boolean {
	return item instanceof Error || Array.isArray(item);
}

function guarded<Source, Context>(
	inner: GraphQLFieldResolver<Source, Context>,
): GraphQLFieldResolver<Source, Context> {
	return (source, args, context, info) => {
		let out: unknown;
		try {
			out = inner(source, args, context, info);
		} catch (error) {
			throw surface(error);
		}
		// Stitching hands back thenables of its own, not only promises.
		if (typeof (out as { then?: unknown } | null)?.then === 'function')
			return Promise.resolve(out).then(surface, (error: unknown) => {
				throw surface(error);
			});
		return surface(out);
	};
}

/**
 * Wraps every field resolver of the stitched schema, so that an error
 * {@link forwardErrors} hid is thrown as its `SubgraphError` at the field it
 * belongs to. Stitching itself only moves returned errors to their path.
 */
export function guardResolvers(schema: GraphQLSchema): void {
	for (const type of Object.values(schema.getTypeMap())) {
		if (!isObjectType(type) || isIntrospectionType(type)) continue;
		for (const field of Object.values(type.getFields()))
			field.resolve = guarded(field.resolve ?? defaultFieldResolver);
	}
}
