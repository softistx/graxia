import { describe, expect, test } from 'bun:test';
import { type PayloadStreamInit, payloadStream } from './stream';

const enc = new TextEncoder();
const make = (
	source: AsyncIterator<unknown>,
	stop: AbortSignal,
	extra: Partial<PayloadStreamInit> = {},
) =>
	payloadStream({
		source,
		scope: (work) => work(),
		format: {
			headers: () => new Headers(),
			chunk: () => enc.encode('x'),
			close: enc.encode('end'),
		},
		prepare: async (value) => value,
		fail: () => undefined,
		keepAliveMs: 0,
		stop,
		clientGone: new AbortController().signal,
		release() {},
		...extra,
	});

const timeout = (ms: number) =>
	new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), ms));

describe('payloadStream', () => {
	test('a stop while the source is suspended in an await ends the stream promptly', async () => {
		const stop = new AbortController();
		let returned = 0;
		const source: AsyncIterator<unknown> = {
			next: () => new Promise(() => {}),
			// A generator suspended in an await queues return() behind its pending next.
			return: () => {
				returned++;
				return new Promise(() => {});
			},
		};
		const { body, done } = make(source, stop.signal);
		const reader = body.getReader();
		const read = reader.read();
		await Promise.resolve();
		stop.abort();
		expect(await Promise.race([done, timeout(500)])).toBeUndefined();
		expect(returned).toBe(1);
		expect((await read).done).toBe(false);
		expect((await reader.read()).done).toBe(true);
	});

	test('the stop signal gets one listener per stream, not per event', async () => {
		const stop = new AbortController();
		let added = 0;
		const original = stop.signal.addEventListener.bind(stop.signal);
		stop.signal.addEventListener = ((...args: Parameters<typeof original>) => {
			added++;
			return original(...args);
		}) as typeof original;
		let n = 0;
		const source: AsyncIterator<unknown> = {
			next: async () =>
				n < 200
					? { done: false, value: n++ }
					: { done: true, value: undefined },
			return: async () => ({ done: true, value: undefined }),
		};
		const { body, done } = make(source, stop.signal);
		const reader = body.getReader();
		let chunks = 0;
		for (;;) {
			const r = await reader.read();
			if (r.done) break;
			chunks++;
		}
		await done;
		expect(chunks).toBe(201);
		expect(added).toBe(1);
	});

	test('the source is released once when the client cancels', async () => {
		let returned = 0;
		const source: AsyncIterator<unknown> = {
			next: () => new Promise(() => {}),
			return: async () => {
				returned++;
				return { done: true, value: undefined };
			},
		};
		const { body, done } = make(source, new AbortController().signal);
		await body.cancel();
		await done;
		expect(returned).toBe(1);
	});
});
