import {
	type ExecutionArgs,
	experimentalExecuteIncrementally,
	legacyExecuteIncrementally,
} from 'graphql';
import type { RequestState } from '../plugins/state';
import type { ExecuteFn, ExecutionOutput } from '../plugins/types';
import { failure, type Outcome } from './outcome';
import type { Runtime } from './runtime';
import { isSingleResult, release, runExecutionStage } from './stage';
import { wouldBeIncremental } from './would-stream';

/** What a query's incremental result hands the transport. */
interface IncrementalResults {
	initialResult: unknown;
	subsequentResults: AsyncGenerator<unknown, void, void>;
}

const isIncremental = (
	result: ExecutionOutput | undefined,
): result is ExecutionOutput & IncrementalResults =>
	typeof result === 'object' &&
	result !== null &&
	'initialResult' in result &&
	typeof (result as { subsequentResults?: { next?: unknown } })
		.subsequentResults?.next === 'function';

/**
 * The executor of queries and mutations: graphql's incremental one in the
 * configured format. It also runs with `incremental: false` (graphql's plain
 * `execute` throws for a schema that declares `@defer`); an incremental
 * result is then refused.
 */
function executorOf(rt: Runtime): ExecuteFn {
	return (
		rt.options.incremental === 'legacy'
			? legacyExecuteIncrementally
			: experimentalExecuteIncrementally
	) as ExecuteFn;
}

/**
 * The payloads of an incremental result as one source: the initial result,
 * then each subsequent one. `return()` ends the subsequent results at once,
 * even while one is pending (it is not a generator, so nothing queues it).
 */
function sourceOf(results: IncrementalResults): AsyncIterator<unknown> {
	let initial = true;
	return {
		next() {
			if (!initial) return results.subsequentResults.next();
			initial = false;
			return Promise.resolve({ done: false, value: results.initialResult });
		},
		return: () => results.subsequentResults.return(),
	};
}

/**
 * Runs a query or a mutation (`onExecute` around the executor). Gives a
 * `result` for one answer, or, when `@defer` or `@stream` made it incremental
 * and the request can stream (`multipart/mixed` or `text/event-stream`), a
 * `stream` outcome. Over plain JSON, or with `incremental: false`, an
 * operation with an active `@defer` or `@stream` is refused with
 * `INCREMENTAL_NOT_SUPPORTED` before any resolver runs (the executor refuses
 * it); an incremental result that still arrives (a plugin's `setResult`) is
 * refused after the fact and its source released.
 */
export async function execution(
	rt: Runtime,
	call: { request: Request; state: RequestState },
	args: ExecutionArgs,
	stream: {
		/** The request accepts a streamed answer. */
		allowed: boolean;
		stop: AbortController;
		scope: <T>(work: () => T) => T;
	},
): Promise<Outcome> {
	const streams = rt.options.incremental !== false && stream.allowed;
	const executor = executorOf(rt);
	let refused = false;
	// The guard sits in graxia's own executor, the innermost one: it runs after
	// every hook and wrapper (a plugin may strip `@defer`) and before graphql
	// calls a resolver, so a mutation never runs for an answer that is refused.
	const guarded: ExecuteFn = streams
		? executor
		: (a) => {
				if (!wouldBeIncremental(a)) return executor(a);
				refused = true;
				return incrementalRefusal(rt).result;
			};
	const run = await runExecutionStage(rt, call, args, 'onExecute', guarded);
	if ('outcome' in run) return run.outcome;
	// A refusal stands even if an after-hook replaced the result.
	if (refused) {
		await release(run.result);
		return incrementalRefusal(rt);
	}
	const { result } = run;
	if (isSingleResult(result))
		return { kind: 'result', result, scope: stream.scope };
	if (streams && isIncremental(result))
		return {
			kind: 'stream',
			subscription: false,
			source: sourceOf(result),
			stop: stream.stop,
			scope: stream.scope,
		};
	await release(result);
	return incrementalRefusal(rt);
}

/** The answer for an incremental operation the request cannot stream. */
function incrementalRefusal(rt: Runtime): Extract<Outcome, { kind: 'result' }> {
	return failure(
		rt.options.incremental === false
			? 'Incremental delivery (@defer, @stream) is disabled (incremental is false).'
			: 'Incremental delivery (@defer, @stream) needs "Accept: multipart/mixed", or "text/event-stream" ranked above JSON.',
		{
			code: 'INCREMENTAL_NOT_SUPPORTED',
			fix:
				rt.options.incremental === false
					? 'Remove @defer and @stream from the operation.'
					: 'Send "Accept: multipart/mixed", or "text/event-stream" ranked above JSON.',
		},
	) as Extract<Outcome, { kind: 'result' }>;
}
