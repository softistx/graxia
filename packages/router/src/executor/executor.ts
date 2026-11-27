import type { FederationSubschemaConfig } from '@graphql-tools/federation';
import {
	type FieldNode,
	getOperationAST,
	Kind,
	type OperationTypeNode,
	print,
} from 'graphql';
import { SubgraphError, toThrown } from '../errors';
import { type ForwardOptions, forwardErrors } from '../forward';
import { logHidden } from '../hidden-log';
import { mockResponse } from '../plan/mock';
import { NO_PHASES, type RouterPluginEngine } from '../plugins/engine';
import { runPlanStep } from '../plugins/plan';
import { runCall } from '../plugins/run';
import { dryOf, requireState, stateOf } from '../plugins/state';
import { callSubgraph, type SubgraphTarget } from './call';
import type { SubgraphResult } from './response';
import { type SubscribeVia, subscribeSubgraph } from './subscribe';

/** What the stitched schema calls to reach one subgraph. */
export type SubgraphExecutor = FederationSubschemaConfig['executor'];

/** One request of the stitched schema to a subgraph. */
type SubgraphRequest = Parameters<SubgraphExecutor>[0];

/** What an executor needs: where its subgraph is, how its errors are forwarded, and the phases around its calls (the router's built-ins among them: without phases no call is signed). */
export type ExecutorOptions = SubgraphTarget &
	ForwardOptions & {
		/** The router phases of the host's plugins; none by default. */
		readonly phases?: RouterPluginEngine | undefined;
		/** How a subscription reaches the subgraph; server-sent events over `transport` by default. */
		readonly via?: SubscribeVia | undefined;
	};

const ROOT_TYPES = {
	query: 'Query',
	mutation: 'Mutation',
	subscription: 'Subscription',
} as const;

/** The name of the entity field of a subgraph: a request that selects it is an entity step, reported by the plan builder. */
const ENTITIES = '_entities';

/**
 * The root fields `request` selects, or `undefined` when it selects none: an
 * entity fetch. Stitching merges the requests of one tick to a subgraph into
 * one, so a request can hold both: its entity fields are left to the plan
 * builder, and its root fields are still a root step.
 */
function rootFields(request: SubgraphRequest): FieldNode[] | undefined {
	const selections =
		getOperationAST(request.document, request.operationName)?.selectionSet
			.selections ?? [];
	const fields = selections.filter(
		(node) => node.kind === Kind.FIELD && node.name.value !== ENTITIES,
	);
	return fields.length > 0 ? (fields as FieldNode[]) : undefined;
}

/** Reports the root step `request` is to `onPlan`, when it is one and the operation's state is known. */
function reportRootStep(
	{ hooks }: RouterPluginEngine,
	request: SubgraphRequest,
	operationType: OperationTypeNode,
	subgraph: string,
): void {
	const state = stateOf(request.context);
	const fieldNodes = state && rootFields(request);
	if (!state || !fieldNodes) return;
	runPlanStep(
		dryOf(request.context) ? [] : hooks.onPlan,
		{
			kind: 'root',
			typeName:
				request.info?.schema.getRootType(operationType)?.name ??
				ROOT_TYPES[operationType],
			subgraph,
			fieldNodes,
			context: request.context,
			state,
		},
		[subgraph],
	);
}

/**
 * graphql 17 hands the operation's abort signal through `info`; upstream's
 * executors still look for `request.signal`, which nothing sets any more.
 */
function clientSignal(request: SubgraphRequest): AbortSignal | undefined {
	const info = request.info as
		| { getAbortSignal?: () => AbortSignal | undefined }
		| undefined;
	return info?.getAbortSignal?.();
}

/**
 * The executor of one subgraph over its transport: a JSON `POST` per request
 * of the stitched schema, through the phases of the router plugins when there
 * are some. A client header is forwarded only by the phases (`propagate`).
 */
export function createExecutor(options: ExecutorOptions): SubgraphExecutor {
	const phases = options.phases ?? NO_PHASES;
	const call = async (
		request: SubgraphRequest,
	): Promise<SubgraphResult | AsyncIterableIterator<SubgraphResult>> => {
		const operationType =
			request.operationType ??
			getOperationAST(request.document, request.operationName)?.operation ??
			('query' as OperationTypeNode);
		reportRootStep(phases, request, operationType, options.subgraph);
		// A dry run (`explain`, the warm-up) plans and calls nothing: stand-in data lets stitching reach the next step.
		const dry = dryOf(request.context);
		if (dry && operationType !== 'subscription')
			return mockResponse(dry.schema, request, operationType);
		const body = JSON.stringify({
			query: print(request.document),
			variables: request.variables,
			operationName: request.operationName,
		});
		const client = clientSignal(request);
		if (operationType === 'subscription')
			return subscribeSubgraph(
				{
					...options,
					via: options.via ?? { kind: 'sse', transport: options.transport },
					phases,
				},
				{
					document: request.document,
					variables: request.variables ?? {},
					operationType,
					body,
					state: () => requireState(request.context),
					client,
				},
			);
		const pending = phases.perCall
			? runCall(phases.hooks, {
					target: options,
					document: request.document,
					variables: request.variables ?? {},
					operationType,
					body,
					state: requireState(request.context),
					client,
				})
			: callSubgraph(options, body, client);
		const { data, errors } = await pending.catch((error: unknown) => {
			if (!(error instanceof SubgraphError)) throw error;
			throw toThrown(error, options.exposeErrors);
		});
		// Outside the call: a failure here is the router's own, not the subgraph's.
		if (!errors) return { data };
		const state = stateOf(request.context);
		return {
			data,
			errors: forwardErrors(
				errors,
				options,
				state && ((hidden) => logHidden(state, hidden)),
			),
		};
	};
	return call as SubgraphExecutor;
}
