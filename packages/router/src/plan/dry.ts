import { GraxiaConfigError, type RequestState } from '@softistx/graxia';
import {
	type DocumentNode,
	experimentalExecuteIncrementally,
	type GraphQLSchema,
	getOperationAST,
	parse,
	typeFromAST,
	validate,
} from 'graphql';
import { dryContext } from '../plugins/state';
import { mockInput } from './mock';
import { openRecorder, type PlanRecord } from './record';

/** The most tokens a document read by a dry run may have: core's default `limits.tokens`. */
export const MAX_TOKENS = 15_000;

/** The supergraph a dry run plans against. */
export interface PlanTarget {
	/** The id of the supergraph. */
	readonly id: string;
	/** The public API schema. */
	readonly schema: GraphQLSchema;
}

/** What a dry run is asked. */
export interface DryOptions {
	readonly operationName?: string | undefined;
	readonly variables?: Readonly<Record<string, unknown>> | undefined;
}

/** A state of its own: a dry run belongs to no request. */
export function bareState(): RequestState {
	const map = new Map<symbol, unknown>();
	return {
		responseHeaders: new Headers(),
		set: (key, value) => void map.set(key.id, value),
		get: (key) => map.get(key.id) as never,
		has: (key) => map.has(key.id),
		require(key) {
			if (!map.has(key.id))
				throw new GraxiaConfigError(`State key ${key.name} is not set.`);
			return map.get(key.id) as never;
		},
	};
}

/** The document, parsed and checked against the schema; throws a `GraxiaConfigError` saying what is wrong. */
export function checked(
	schema: GraphQLSchema,
	source: string | DocumentNode,
): DocumentNode {
	let document: DocumentNode;
	try {
		document =
			typeof source === 'string'
				? parse(source, { maxTokens: MAX_TOKENS })
				: source;
	} catch (error) {
		throw new GraxiaConfigError(
			`router.explain: the document is not valid GraphQL: ${(error as Error).message}`,
			{ cause: error },
		);
	}
	const [first] = validate(schema, document);
	if (first)
		throw new GraxiaConfigError(
			`router.explain: the document is not valid against the supergraph: ${first.message}`,
		);
	return document;
}

/**
 * Plans an operation without fetching anything: the stitched schema executes
 * it, and each of its subgraph calls is answered with stand-in data shaped by
 * the request (see `mockResponse`), so the steps that follow are planned too.
 * Variables not given are stand-ins of their type. The host's `onPlan` hooks
 * do not run: this is not a request. Throws a `GraxiaConfigError` for a
 * document that is invalid, has no such operation, or is a subscription.
 */
export async function dryPlan(
	target: PlanTarget,
	document: DocumentNode,
	options: DryOptions = {},
): Promise<PlanRecord> {
	const operation = getOperationAST(document, options.operationName);
	if (!operation)
		throw new GraxiaConfigError(
			options.operationName
				? `router.explain: the document has no operation named ${JSON.stringify(options.operationName)}.`
				: 'router.explain: the document has several operations or none: pass operationName.',
		);
	if (operation.operation === 'subscription')
		throw new GraxiaConfigError(
			'router.explain: a subscription has no plan to explain; explain the query or mutation that reads the same data.',
		);
	const variableValues: Record<string, unknown> = { ...options.variables };
	for (const definition of operation.variableDefinitions ?? []) {
		const name = definition.variable.name.value;
		const type = typeFromAST(target.schema, definition.type);
		if (variableValues[name] === undefined && type && !definition.defaultValue)
			variableValues[name] = mockInput(target.schema, type as never);
	}
	const state = bareState();
	const recorder = openRecorder(
		state,
		target.id,
		operation.name?.value ?? null,
	);
	const result = await experimentalExecuteIncrementally({
		schema: target.schema,
		document,
		operationName: operation.name?.value,
		variableValues,
		contextValue: dryContext(state, { schema: target.schema }),
	});
	// A deferred fragment plans when its payload is read.
	if ('subsequentResults' in result)
		for await (const _ of result.subsequentResults) void _;
	return recorder.snapshot();
}
