import { createStateKey, type RequestState } from '@softistx/graxia';
import {
	defaultFieldResolver,
	GraphQLError,
	type GraphQLFieldResolver,
	type GraphQLFormattedError,
	type GraphQLSchema,
	isIntrospectionType,
	isObjectType,
} from 'graphql';
import { planFailed, SubgraphError } from './errors';
import type { ForwardSubgraphErrors } from './options';

/** Where a masked error carries the failure the router reports; a symbol, so it is never serialised. */
const HIDDEN = Symbol('graxia.router.hidden');

/** Where an operation keeps the failures `hide` made, so those no field carried are reported when it ends. */
const HIDDEN_LOG = createStateKey<SubgraphError[]>('router:hidden-errors');

/** The failures that no field of the operation carried: reported by {@link claimed}'s complement. */
const claimed = new WeakSet<SubgraphError>();

/** Records a failure `hide` made in the operation's state. */
export function logHidden(state: RequestState, hidden: SubgraphError): void {
	const log = state.get(HIDDEN_LOG);
	if (log) log.push(hidden);
	else state.set(HIDDEN_LOG, [hidden]);
}

/**
 * The failures of the operation that no field carried to core, so core never
 * reports them: the hidden errors joined behind a coded first error, and a
 * hidden error that matches no field. A failure a field carries is reported
 * by core (masked) with the ones joined behind it.
 */
export function strayHidden(state: RequestState): readonly SubgraphError[] {
	return (state.get(HIDDEN_LOG) ?? []).filter((error) => !claimed.has(error));
}

/** How the errors a subgraph returned are forwarded. */
export interface ForwardOptions {
	/** The subgraph's name, as composed. */
	readonly subgraph: string;
	readonly forward: ForwardSubgraphErrors;
	/** Whether `extensions.subgraph` is added to what is forwarded as is (only on an unmasked router). */
	readonly exposeErrors: boolean;
}

/** The error the client reads in place of one the router does not forward, should it ever get past {@link guardResolvers}. */
function hide(
	error: GraphQLFormattedError,
	subgraph: string,
	log: HiddenLog | undefined,
): GraphQLFormattedError {
	const hidden = new SubgraphError(
		'INTERNAL_SERVER_ERROR',
		subgraph,
		`The ${subgraph} subgraph returned an error the router does not forward: ${error.message}`,
		{ cause: error },
	);
	log?.(hidden);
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
	log: HiddenLog | undefined,
): GraphQLFormattedError {
	const code = error.extensions?.['code'];
	if (typeof code !== 'string' || code === 'INTERNAL_SERVER_ERROR')
		return hide(error, subgraph, log);
	const fix = error.extensions?.['fix'];
	return {
		message: error.message,
		...(error.path ? { path: error.path } : {}),
		extensions: { code, ...(typeof fix === 'string' ? { fix } : {}) },
	};
}

/** Told of each failure the router hides, so it can be reported when no field carries it. */
export type HiddenLog = (hidden: SubgraphError) => void;

/**
 * The errors of a subgraph's response, as the stitched schema may place them
 * in the client's. `log` receives the failure of each one the router hides.
 */
export function forwardErrors(
	errors: readonly GraphQLFormattedError[],
	{ subgraph, forward, exposeErrors }: ForwardOptions,
	log?: HiddenLog,
): GraphQLFormattedError[] {
	if (forward === 'coded')
		return errors.map((error) => reduce(error, subgraph, log));
	if (!exposeErrors) return [...errors];
	return errors.map((error) => ({
		...error,
		extensions: { ...error.extensions, subgraph },
	}));
}

/** The failures hidden with the one a field threw, when a response joined several: by the one thrown. */
const joined = new WeakMap<object, SubgraphError[]>();

/** The failure a hidden error carries, or `undefined` for any other value. */
function hiddenOf(value: unknown): SubgraphError | undefined {
	if (!(value instanceof Error)) return undefined;
	const { extensions } = value as { extensions?: Record<symbol, unknown> };
	return extensions?.[HIDDEN] as SubgraphError | undefined;
}

/**
 * The other failures of the response `error` was hidden from: stitching
 * joins the errors of one null response and a field throws only the first,
 * so the report of that one carries the rest.
 */
export function hiddenWith(error: unknown): readonly SubgraphError[] {
	return (error instanceof SubgraphError && joined.get(error)) || [];
}

/**
 * What a field resolver hands graphql for `value`: the failure a hidden error
 * carries, in its place. A plain `Error`, so core masks it and reports it.
 */
function surface(value: unknown, exposed: boolean): unknown {
	if (value instanceof AggregateError) {
		// Stitching joins several errors of one null response; the first one says where.
		const first = hiddenOf(value.errors[0]);
		// A coded first error is no failure of core's: the hidden ones behind it stay unclaimed, reported when the operation ends.
		if (!first) return surface(value.errors[0], exposed);
		claimed.add(first);
		const rest = value.errors
			.slice(1)
			.map(hiddenOf)
			.filter(
				(other): other is SubgraphError =>
					other !== undefined && other !== first,
			);
		for (const other of rest) claimed.add(other);
		if (rest.length > 0) joined.set(first, rest);
		return first;
	}
	if (value instanceof Error) {
		const hidden = hiddenOf(value);
		if (hidden) claimed.add(hidden);
		return hidden ?? plannerFailure(value, exposed) ?? exposable(value);
	}
	if (Array.isArray(value) && value.some(needsSurface))
		return value.map((item) => surface(item, exposed));
	return value;
}

/**
 * A forwarded error as stitching 11 returns it keeps the subgraph's raw
 * error object as its `originalError`, which core's masking reads as a
 * library failure. Rebuilt without that cause, it is the coded error the
 * subgraph answered; any other error is returned as is.
 *
 * @internal Exported for the spec; not part of the package's entry.
 */
export function exposable(error: Error): Error {
	if (!(error instanceof GraphQLError)) return error;
	const cause: unknown = error.originalError;
	if (cause === undefined || cause instanceof Error) return error;
	return new GraphQLError(error.message, {
		nodes: error.nodes,
		source: error.source,
		positions: error.positions,
		path: error.path,
		extensions: error.extensions,
	});
}

/**
 * The router's own error for one the query planner raised (see {@link planFailed}),
 * or `undefined` for any other error. The planner marks its errors with
 * `extensions.CRITICAL_ERROR` and gives them no cause: an error a subgraph
 * returned, forwarded verbatim, keeps the subgraph's raw object as its cause
 * (see {@link exposable}) and is not the planner's.
 */
function plannerFailure(error: Error, exposed: boolean): Error | undefined {
	const planner = plannerOrigin(error);
	return planner ? planFailed(planner, exposed) : undefined;
}

/**
 * The planner's error behind `error`: the error itself, or the one a
 * delegation relocated (`relocatedError` keeps the original as its cause and
 * copies its extensions), found by walking the causes while they are
 * GraphQL errors. A chain that ends in anything else (a subgraph's raw
 * object, a plain `Error`) is not the planner's.
 */
function plannerOrigin(error: Error): GraphQLError | undefined {
	let current: unknown = error;
	while (current instanceof GraphQLError) {
		const cause: unknown = current.originalError;
		if (cause === undefined || cause === null)
			return current.extensions?.['CRITICAL_ERROR'] === true
				? current
				: undefined;
		current = cause;
	}
	return undefined;
}

function needsSurface(item: unknown): boolean {
	return item instanceof Error || Array.isArray(item);
}

function guarded<Source, Context>(
	inner: GraphQLFieldResolver<Source, Context>,
	exposed: boolean,
): GraphQLFieldResolver<Source, Context> {
	return (source, args, context, info) => {
		let out: unknown;
		try {
			out = inner(source, args, context, info);
		} catch (error) {
			throw surface(error, exposed);
		}
		// Stitching hands back thenables of its own, not only promises.
		if (typeof (out as { then?: unknown } | null)?.then === 'function')
			return Promise.resolve(out).then(
				(done) => surface(done, exposed),
				(error: unknown) => {
					throw surface(error, exposed);
				},
			);
		return surface(out, exposed);
	};
}

/**
 * Wraps every field resolver of the stitched schema, so that an error
 * {@link forwardErrors} hid is thrown as its `SubgraphError` at the field it
 * belongs to. Stitching itself only moves returned errors to their path.
 */
export function guardResolvers(
	schema: GraphQLSchema,
	exposeErrors: boolean,
): void {
	for (const type of Object.values(schema.getTypeMap())) {
		if (!isObjectType(type) || isIntrospectionType(type)) continue;
		for (const field of Object.values(type.getFields()))
			field.resolve = guarded(
				field.resolve ?? defaultFieldResolver,
				exposeErrors,
			);
	}
}
