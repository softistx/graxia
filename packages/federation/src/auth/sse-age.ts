import type { GraxiaPlugin } from '@softistx/graxia';
import { refusalError } from './refusal';
import { OVER_AGE_REFUSAL } from './socket-age';

/** What `onSubscribe` executes to: core keeps the type internal. */
type ExecutionOutput = Parameters<
	Parameters<NonNullable<GraxiaPlugin['onSubscribe']>>[0]['setResult']
>[0];

const MAX_TIMER_MS = 2_147_483_647;

const isStream = (
	output: ExecutionOutput,
): output is Extract<ExecutionOutput, AsyncIterable<unknown>> =>
	typeof output === 'object' &&
	output !== null &&
	Symbol.asyncIterator in output;

const EXPIRED = Symbol('expired');

/** The error an aged stream ends with: the expiry code, worded for a stream. */
const ageError = () =>
	refusalError({
		...OVER_AGE_REFUSAL,
		fix: 'This stream outlived its token: subscribe again with a new token. A stream lives at most maxConnectionAgeSeconds after it opens.',
	});

const DONE: IteratorResult<unknown, void> = { done: true, value: undefined };

/**
 * Bounds the life of the event stream of a subscription signed by the router:
 * `maxConnectionAgeSeconds` after it opens, the stream ends with one last
 * `next` event carrying the `SUBGRAPH_TOKEN_EXPIRED` error (the code of the
 * age limit over a socket), then the `complete` core sends when a source ends.
 * The error is the source failing with an exposed error, so core frames it as
 * it frames any failing stream. A single result (a refused or failed
 * subscription) is returned as it is. The source is released once, at the
 * deadline or when the client leaves, and the timer is cleared when the stream
 * ends.
 */
export function boundStream(
	output: ExecutionOutput,
	ageSeconds: number,
): ExecutionOutput {
	if (!isStream(output)) return output;
	const source = output[Symbol.asyncIterator]() as AsyncIterator<unknown>;
	let expired = false;
	let wake: (() => void) | undefined;
	const timer = setTimeout(
		() => {
			expired = true;
			wake?.();
		},
		Math.min(ageSeconds * 1000, MAX_TIMER_MS),
	);
	let over = false;
	let released: Promise<unknown> | undefined;
	const finish = () => {
		over = true;
		clearTimeout(timer);
	};
	const release = (value?: unknown) => {
		released ??= Promise.resolve(source.return?.(value)).catch(() => {});
		return released;
	};
	/** The age is reached: the source is released, once, and the stream fails with the expiry error. */
	const expire = (): never => {
		finish();
		void release();
		throw ageError();
	};
	const bounded: AsyncIterableIterator<unknown> = {
		[Symbol.asyncIterator]: () => bounded,
		async next() {
			if (over) return DONE;
			if (expired) return expire();
			const waiter = Promise.withResolvers<typeof EXPIRED>();
			wake = () => waiter.resolve(EXPIRED);
			const pending = source.next();
			pending.catch(() => {});
			let step: IteratorResult<unknown, unknown> | typeof EXPIRED;
			try {
				step = await Promise.race([pending, waiter.promise]);
			} catch (error) {
				finish();
				throw error;
			} finally {
				wake = undefined;
			}
			if (step === EXPIRED) return expire();
			if (step.done) finish();
			return step;
		},
		async return(value) {
			finish();
			if (!released) await release(value);
			return { done: true, value };
		},
		async throw(error) {
			finish();
			if (source.throw) return source.throw(error);
			throw error;
		},
	};
	return bounded as ExecutionOutput;
}
