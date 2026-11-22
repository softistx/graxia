import { createStateKey } from '@softistx/graxia';
import { SubgraphError } from '../errors';
import type { RouterPlugin } from '../plugins/types';
import {
	ATTR,
	type RouterSpan,
	type RouterTelemetry,
	SPAN,
} from '../telemetry';
import { recorderOf } from './record';

/** The `graphql.router.plan` span of an operation: the parent of its calls' spans. */
export const PLAN_SPAN = createStateKey<RouterSpan>('graxia.router.plan.span');

/** The message of what made a call fail, or `undefined` for a call that answered without errors. */
function failureOf(
	error: unknown,
	result: { errors?: readonly { message?: unknown }[] | undefined } | undefined,
): string | undefined {
	if (error !== undefined)
		return error instanceof Error ? error.message : String(error);
	const first = result?.errors?.[0];
	return first
		? String(first.message ?? 'The subgraph answered an error.')
		: undefined;
}

/** The error code of what made a call fail: the router's own, or the code a subgraph answered. */
function codeOf(
	error: unknown,
	result:
		| {
				errors?:
					| readonly { extensions?: Record<string, unknown> }[]
					| undefined;
		  }
		| undefined,
): string | undefined {
	if (error instanceof SubgraphError) return error.code;
	const code = (
		error === undefined ? result?.errors?.[0]?.extensions : undefined
	)?.['code'];
	return typeof code === 'string' ? code : undefined;
}

/**
 * The router's built-in around every call to a subgraph: it times the call
 * into the operation's plan record, opens its `graphql.subgraph.request`
 * span under the operation's `graphql.router.plan` span, and continues the
 * trace in the subgraph with a `traceparent` header. The header reaches the
 * subgraph over a JSON `POST`, over server-sent events and, as a header of
 * the upgrade request, over a socket. Nothing is sent when the trace is not
 * sampled, and a client's own `traceparent` is not forwarded then either
 * unless `propagate` names it.
 */
export function calls(telemetry: RouterTelemetry | undefined): RouterPlugin {
	return {
		name: 'router:calls',
		onSubgraphRequest({ subgraph, headers, state, transport, attempt }) {
			const recorder = recorderOf(state);
			const done = recorder?.startFetch(subgraph, transport);
			const span = telemetry?.start(
				SPAN.subgraphRequest,
				{
					kind: 'client',
					attributes: {
						[ATTR.subgraph]: subgraph,
						[ATTR.transport]: transport,
						[ATTR.attempt]: attempt,
						[ATTR.planCache]: recorder?.cache ?? 'off',
					},
				},
				state.get(PLAN_SPAN),
			);
			if (span?.context.sampled) headers.set('traceparent', span.traceparent());
			if (!done && !span) return;
			return ({ result, error }) => {
				const failure = failureOf(error, result);
				done?.(
					failure,
					failure === undefined ? undefined : codeOf(error, result),
				);
				if (!span) return;
				span.attribute(ATTR.status, failure === undefined ? 'ok' : 'error');
				if (error !== undefined) span.fail(error);
				span.end();
			};
		},
	};
}
