import type { RequestState } from '@softistx/graxia';
import type { DocumentNode, OperationTypeNode } from 'graphql';
import { SubgraphError } from '../errors';
import {
	defaultHeaders,
	openCall,
	type SubgraphAnswer,
	type SubgraphTarget,
} from '../executor/call';
import type { SubgraphResult } from '../executor/response';
import type { PhaseHooks } from './engine';
import type { OnSubgraphRequestDone, SubgraphFetch } from './types';

/** How many times one call is sent at most: the first call and four retries. */
export const MAX_SUBGRAPH_ATTEMPTS = 5;

/** One request of the stitched schema to a subgraph, as the phases see it. */
export interface PhasedCall {
	readonly target: SubgraphTarget;
	readonly document: DocumentNode;
	readonly variables: Readonly<Record<string, unknown>>;
	readonly operationType: OperationTypeNode;
	/** The JSON body of the call. */
	readonly body: string;
	readonly state: RequestState;
	/** The operation's abort signal. */
	readonly client: AbortSignal | undefined;
}

/** How one attempt ended, short of a throw: with a result, or with a failure a hook asked to retry. */
export type Ended = { result: SubgraphResult } | { retry: SubgraphError };

export type After = Extract<
	Awaited<ReturnType<PhaseHooks['onSubgraphRequest'][number]['run']>>,
	(...args: never) => unknown
>;

/** Runs `onSubgraphError` over a failed call: the first hook that decides ends the stage. */
export async function runError(
	hooks: PhaseHooks['onSubgraphError'],
	call: PhasedCall,
	error: SubgraphError,
	attempt: number,
): Promise<Ended> {
	let ended: Ended | undefined;
	for (const hook of hooks) {
		await hook.run({
			subgraph: call.target.subgraph,
			error,
			attempt,
			operationType: call.operationType,
			state: call.state,
			retry() {
				if (attempt < MAX_SUBGRAPH_ATTEMPTS) ended = { retry: error };
			},
			setResult(result) {
				ended = { result };
			},
		});
		if (ended) return ended;
	}
	throw error;
}

/** Runs `onSubgraphResponse` over an answer: every hook, the last `setResult` wins. */
export async function runResponse(
	hooks: PhaseHooks['onSubgraphResponse'],
	call: PhasedCall,
	answer: SubgraphAnswer,
	durationMs: number,
): Promise<SubgraphResult> {
	let { result } = answer;
	for (const hook of hooks) {
		await hook.run({
			subgraph: call.target.subgraph,
			status: answer.status,
			headers: answer.headers,
			get result() {
				return result;
			},
			durationMs,
			state: call.state,
			setResult(replaced) {
				result = replaced;
			},
		});
	}
	return result;
}

/** One attempt: the request hooks, then the call and the hooks of how it ended. */
async function attemptCall(
	hooks: PhaseHooks,
	call: PhasedCall,
	attempt: number,
	afters: After[],
): Promise<Ended> {
	const { target } = call;
	const open = openCall(target, call.client);
	const headers = defaultHeaders();
	let send: SubgraphFetch = target.transport;
	let responded: { result: SubgraphResult } | undefined;
	for (const hook of hooks.onSubgraphRequest) {
		const returned = await hook.run({
			subgraph: target.subgraph,
			url: target.url,
			document: call.document,
			variables: call.variables,
			operationType: call.operationType,
			transport: 'http',
			headers,
			body: call.body,
			signal: open.signal,
			attempt,
			state: call.state,
			get fetch() {
				return send;
			},
			setFetch(fetch) {
				send = fetch;
			},
			respond(result) {
				responded = { result };
			},
		});
		if (typeof returned === 'function') afters.push(returned);
		if (responded) return responded;
	}
	const started = performance.now();
	let answer: SubgraphAnswer;
	try {
		answer = await open.send(call.body, headers, send);
	} catch (error) {
		// The client left: not a failure of the subgraph.
		if (!(error instanceof SubgraphError)) throw error;
		return runError(hooks.onSubgraphError, call, error, attempt);
	}
	const durationMs = performance.now() - started;
	return {
		result: await runResponse(
			hooks.onSubgraphResponse,
			call,
			answer,
			durationMs,
		),
	};
}

/** Runs the after-hooks in reverse order, all of them; rethrows the first error. */
export async function runAfters(
	afters: readonly After[],
	done: OnSubgraphRequestDone,
): Promise<void> {
	let first: unknown;
	let failed = false;
	for (let i = afters.length - 1; i >= 0; i--) {
		try {
			await afters[i]?.(done);
		} catch (error) {
			if (!failed) first = error;
			failed = true;
		}
	}
	if (failed) throw first;
}

/**
 * One call to a subgraph through the phases around it: `onSubgraphRequest`,
 * the call, `onSubgraphResponse` or `onSubgraphError`, then the after-hooks
 * of `onSubgraphRequest` in reverse order; again from the start when a hook
 * asked to retry. Resolves to the result the stitched schema reads. Throws
 * the {@link SubgraphError} no hook handled, or what a hook threw, as it is:
 * the first error of an attempt wins, an after-hook's included.
 */
export async function runCall(
	hooks: PhaseHooks,
	call: PhasedCall,
): Promise<SubgraphResult> {
	for (let attempt = 1; ; attempt += 1) {
		const afters: After[] = [];
		let ended: Ended | undefined;
		let error: unknown;
		let failed = false;
		try {
			ended = await attemptCall(hooks, call, attempt, afters);
		} catch (thrown) {
			error = thrown;
			failed = true;
		}
		const result = ended && 'result' in ended ? ended.result : undefined;
		const retried = ended !== undefined && 'retry' in ended;
		try {
			await runAfters(afters, {
				result,
				error: ended && 'retry' in ended ? ended.retry : error,
				retried,
			});
		} catch (thrown) {
			if (!failed) error = thrown;
			failed = true;
		}
		if (failed) throw error;
		if (result) return result;
	}
}
