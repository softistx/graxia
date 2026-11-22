import { definePlugin, type GraxiaPlugin } from '@softistx/graxia';
import { isSingle } from '../critical';
import type { ForwardSubgraphErrors } from '../options';
import { type PlanRecord, recorderOf } from '../plan/record';

/** The request header that asks for `extensions.queryPlan`. */
export const EXPLAIN_HEADER = 'x-graxia-explain';

/** One field of the operation and the subgraphs that answered it. */
export interface PlanField {
	/** The type the field belongs to. */
	readonly type: string;
	readonly field: string;
	/** The subgraphs fetched for the field, in order (the one subgraph that owns a root field). */
	readonly subgraphs: readonly string[];
	/** The plan step the field belongs to (`PlanStep.index`). */
	readonly step: number;
}

/** One call to a subgraph, in the order the calls started. */
export interface PlanCall {
	/** From 1, in start order. */
	readonly order: number;
	readonly subgraph: string;
	readonly transport: string;
	/** Milliseconds after the first call. */
	readonly startMs: number;
	readonly durationMs: number;
	readonly status: 'ok' | 'error';
	readonly error?: string;
}

/** What `extensions.queryPlan` holds: the plan of one operation and what its calls took. */
export interface QueryPlan {
	readonly supergraph: string;
	readonly operationName: string | null;
	readonly cache: PlanRecord['cache'];
	readonly fields: readonly PlanField[];
	readonly fetches: readonly PlanCall[];
	/** From the first call's start to the last one's end, in milliseconds. */
	readonly totalMs: number;
}

/** A failed call's error: its message when errors are forwarded `verbatim`, only its code when they are `coded` (a message can name an internal URL). */
function errorOf(
	call: PlanRecord['fetches'][number],
	forward: ForwardSubgraphErrors,
): { error?: string } {
	if (call.error === undefined) return {};
	if (forward === 'verbatim') return { error: call.error };
	return { error: call.errorCode ?? 'SUBGRAPH_ERROR' };
}

const round = (ms: number) => Math.round(ms * 100) / 100;

/** The `queryPlan` extension of a plan record: the subgraph per field, the fetch order and the durations. */
export function queryPlanOf(
	record: PlanRecord,
	forward: ForwardSubgraphErrors = 'verbatim',
): QueryPlan {
	const fields = (record.planned ?? record.steps).flatMap((step) =>
		step.fields.map(
			(field): PlanField => ({
				type: step.typeName,
				field,
				subgraphs: step.fetches.length > 0 ? step.fetches : [step.subgraph],
				step: step.index,
			}),
		),
	);
	const fetches = [...record.fetches]
		.sort((a, b) => a.startedAt - b.startedAt)
		.map(
			(call, index): PlanCall => ({
				order: index + 1,
				subgraph: call.subgraph,
				transport: call.transport,
				startMs: round(call.startedAt),
				durationMs: round(call.durationMs),
				status: call.status,
				...errorOf(call, forward),
			}),
		);
	const end = Math.max(0, ...fetches.map((c) => c.startMs + c.durationMs));
	return {
		supergraph: record.supergraph,
		operationName: record.operationName,
		cache: record.cache,
		fields,
		fetches,
		totalMs: round(end),
	};
}

/**
 * Adds `extensions.queryPlan` to the result of a request that sends
 * `x-graxia-explain: 1`. Added by the router only when its `explain` option is
 * on and `NODE_ENV` is not `production`; a streamed result (`@defer`,
 * `@stream`) and a subscription get none. An internal plugin of the router.
 */
export function explainPlugin(
	forward: ForwardSubgraphErrors = 'verbatim',
): GraxiaPlugin<any, any> {
	return definePlugin({
		name: 'router:explain',
		onExecute({ request, state }) {
			if (request.headers.get(EXPLAIN_HEADER) !== '1') return;
			return ({ result, setResult }) => {
				const record = recorderOf(state)?.snapshot();
				if (!record || !result || !isSingle(result)) return;
				setResult({
					...result,
					extensions: {
						...result.extensions,
						queryPlan: queryPlanOf(record, forward),
					},
				});
			};
		},
	});
}
