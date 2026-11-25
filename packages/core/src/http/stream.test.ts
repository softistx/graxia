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

	test('the stop signal gets one abort listener per stream, not one per event', async () => {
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

	const result = (value: unknown, done = false) => ({ done, value });
	const read = async (reader: ReadableStreamDefaultReader<Uint8Array>) => {
		const r = await reader.read();
		return r.done ? 'done' : new TextDecoder().decode(r.value);
	};

	test('a source error while a pull is pending ends the stream with the failure payload', async () => {
		const pull = Promise.withResolvers<IteratorResult<unknown>>();
		const failed: unknown[] = [];
		const source: AsyncIterator<unknown> = {
			next: () => pull.promise,
			return: async () => result(undefined, true),
		};
		const { body, done } = make(source, new AbortController().signal, {
			fail: (error) => {
				failed.push(error);
				return 'last';
			},
		});
		const reader = body.getReader();
		const first = reader.read();
		await Promise.resolve();
		const boom = new Error('boom');
		pull.reject(boom);
		expect((await first).done).toBe(false);
		await done;
		expect(failed).toEqual([boom]);
		expect(await read(reader)).toBe('end');
		expect(await read(reader)).toBe('done');
	});

	test('a stop during prepare ends the stream without writing the payload', async () => {
		const stop = new AbortController();
		const prepared = Promise.withResolvers<unknown>();
		const entered = Promise.withResolvers<void>();
		let returned = 0;
		const source: AsyncIterator<unknown> = {
			next: async () => result(1),
			return: async () => {
				returned++;
				return result(undefined, true);
			},
		};
		const { body, done } = make(source, stop.signal, {
			prepare: () => {
				entered.resolve();
				return prepared.promise;
			},
		});
		const reader = body.getReader();
		const first = reader.read();
		await entered.promise;
		stop.abort();
		await done;
		prepared.resolve('late');
		expect(returned).toBe(1);
		expect(await first).toMatchObject({ done: false });
		expect(await read(reader)).toBe('done');
	});

	test('a return() that throws synchronously does not keep done pending', async () => {
		const stop = new AbortController();
		const source: AsyncIterator<unknown> = {
			next: () => new Promise(() => {}),
			return: () => {
				throw new Error('return threw');
			},
		};
		const { body, done } = make(source, stop.signal);
		const reader = body.getReader();
		const first = reader.read();
		await Promise.resolve();
		stop.abort();
		await done;
		expect((await first).done).toBe(false);
		expect(await read(reader)).toBe('done');
	});

	test('a return() that rejects does not keep done pending nor leak an unhandled rejection', async () => {
		const stop = new AbortController();
		const unhandled: unknown[] = [];
		const onUnhandled = (reason: unknown) => unhandled.push(reason);
		process.on('unhandledRejection', onUnhandled);
		try {
			const source: AsyncIterator<unknown> = {
				next: () => new Promise(() => {}),
				return: () => Promise.reject(new Error('return rejected')),
			};
			const { body, done } = make(source, stop.signal);
			const reader = body.getReader();
			const first = reader.read();
			await Promise.resolve();
			stop.abort();
			await done;
			await first;
			// Let a pending unhandled rejection surface.
			await new Promise((resolve) => setImmediate(resolve));
			expect(unhandled).toEqual([]);
		} finally {
			process.off('unhandledRejection', onUnhandled);
		}
	});

	test('a stop while a pull is pending after the source already yielded ends the stream', async () => {
		const stop = new AbortController();
		const second = Promise.withResolvers<IteratorResult<unknown>>();
		let calls = 0;
		let returned = 0;
		const source: AsyncIterator<unknown> = {
			next: () => (calls++ === 0 ? Promise.resolve(result(1)) : second.promise),
			return: () => {
				returned++;
				return new Promise(() => {});
			},
		};
		const { body, done } = make(source, stop.signal);
		const reader = body.getReader();
		expect(await read(reader)).toBe('x');
		// The next pull is now waiting on the source.
		const next = reader.read();
		await Promise.resolve();
		stop.abort();
		await done;
		expect(returned).toBe(1);
		expect(await next).toMatchObject({ done: false });
		expect(await read(reader)).toBe('done');
		second.resolve(result(2));
	});
});
