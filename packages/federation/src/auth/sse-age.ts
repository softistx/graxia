import type { GraxiaPlugin } from '@softistx/graxia';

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

/**
 * Bounds the life of the event stream of a subscription signed by the router:
 * `maxConnectionAgeSeconds` after it opens, the stream ends as if its source
 * had completed, which core sends as a final `complete` event before it
 * closes the response. A single result (a refused or failed subscription) is
 * returned as it is. The source is released at the deadline, and the timer is
 * cleared when the stream ends or the client leaves.
 */
export function boundStream(
	output: ExecutionOutput,
	ageSeconds: number,
): ExecutionOutput {
	if (!isStream(output)) return output;
	const source = output[Symbol.asyncIterator]() as AsyncIterator<unknown>;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const expired = new Promise<typeof EXPIRED>((resolve) => {
		timer = setTimeout(
			() => resolve(EXPIRED),
			Math.min(ageSeconds * 1000, MAX_TIMER_MS),
		);
	});
	const stop = () => clearTimeout(timer);
	const end = (): IteratorResult<unknown, void> => ({
		done: true,
		value: undefined,
	});
	let over = false;
	const bounded: AsyncIterableIterator<unknown> = {
		[Symbol.asyncIterator]: () => bounded,
		async next() {
			if (over) return end();
			const pending = source.next();
			pending.catch(() => {});
			const step = await Promise.race([pending, expired]);
			if (step === EXPIRED) {
				over = true;
				// The source may be idle: its release is not awaited.
				Promise.resolve(source.return?.()).catch(() => {});
				return end();
			}
			if (step.done) stop();
			return step;
		},
		async return(value) {
			stop();
			over = true;
			await source.return?.(value);
			return { done: true, value };
		},
		async throw(error) {
			stop();
			over = true;
			if (source.throw) return source.throw(error);
			throw error;
		},
	};
	return bounded as ExecutionOutput;
}

const EXPIRED = Symbol('expired');
