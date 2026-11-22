import { forwardErrors } from '../forward';
import {
	type After,
	type PhasedCall,
	runAfters,
	runResponse,
} from '../plugins/run';
import type { SubgraphResult } from './response';
import type { SubscribeOptions } from './subscribe';
import type { Upstream } from './upstream';

/** An iterator over one result, for a hook that answered in place of the subgraph. */
export function single(
	result: SubgraphResult,
): AsyncIterableIterator<SubgraphResult> {
	const once = [result][Symbol.iterator]();
	const iterator: AsyncIterableIterator<SubgraphResult> = {
		next: async () => once.next() as IteratorResult<SubgraphResult, undefined>,
		return: async () => ({ done: true, value: undefined }),
		[Symbol.asyncIterator]: () => iterator,
	};
	return iterator;
}

/** What a failure of one subscription is turned into: the error a hook did not answer. */
export type Fail = (error: unknown) => Promise<SubgraphResult>;

/**
 * Wraps an open upstream as the iterator the stitched schema reads: each
 * result goes through `onSubgraphResponse` and the forwarding of errors; a
 * failure goes through `onSubgraphError` (a `retry` is ignored: a stream that
 * began cannot be replayed) and then ends the stream; `return` closes the
 * upstream and runs the after-hooks of `onSubgraphRequest` once.
 */
export function iterate(
	options: SubscribeOptions,
	upstream: Upstream,
	call: PhasedCall | undefined,
	afters: After[],
	fail: Fail,
): AsyncIterableIterator<SubgraphResult> {
	const { hooks } = options.phases;
	let finished = false;
	let last = performance.now();
	const finish = async (result?: SubgraphResult, error?: unknown) => {
		if (finished) return;
		finished = true;
		await upstream.close();
		await runAfters(afters, { result, error, retried: false });
	};
	const iterator: AsyncIterableIterator<SubgraphResult> = {
		async next() {
			if (finished) return { done: true, value: undefined };
			let step: IteratorResult<SubgraphResult, void>;
			try {
				step = await upstream.next();
			} catch (error) {
				// A failure ends the stream: what a hook answers is its last result.
				try {
					const answered = await fail(error);
					await finish(answered);
					return { done: false, value: answered };
				} catch (thrown) {
					await finish(undefined, thrown).catch(() => {});
					throw thrown;
				}
			}
			if (step.done) {
				await finish();
				return { done: true, value: undefined };
			}
			const started = last;
			last = performance.now();
			const answer = {
				result: step.value,
				status: upstream.status,
				headers: upstream.headers,
			};
			try {
				const result = call
					? await runResponse(
							hooks.onSubgraphResponse,
							call,
							answer,
							last - started,
						)
					: step.value;
				return {
					done: false,
					value: result.errors
						? {
								data: result.data,
								errors: forwardErrors(result.errors, options),
							}
						: { data: result.data },
				};
			} catch (thrown) {
				// A rejected `next()` is not followed by `return()`: close here.
				await finish(undefined, thrown).catch(() => {});
				throw thrown;
			}
		},
		async return() {
			await finish();
			return { done: true, value: undefined };
		},
		[Symbol.asyncIterator]: () => iterator,
	};
	return iterator;
}
