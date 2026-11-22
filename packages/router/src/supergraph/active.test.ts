import { expect, test } from 'bun:test';
import type { Generation } from '../generation';
import { activate } from './active';

/** A generation whose `fetch` answers `response`, enough for the drain count. */
function generationAnswering(response: () => Response): Generation<object> {
	return {
		graxia: {
			fetch: async () => response(),
			execute: async () => ({}),
		},
	} as unknown as Generation<object>;
}

/** Whether the drain is idle right now. */
async function idle(whenIdle: Promise<void>): Promise<boolean> {
	return Promise.race([
		whenIdle.then(() => true),
		Bun.sleep(30).then(() => false),
	]);
}

test('a plain response ends its count when it is returned', async () => {
	const active = activate(
		generationAnswering(() => Response.json({ data: null })),
	);
	await active.fetch(new Request('http://x.local/graphql'));
	expect(await idle(active.drain.whenIdle())).toBe(true);
});

test('an event stream counts until its body is read to the end', async () => {
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(new TextEncoder().encode('data: 1\n\n'));
			setTimeout(() => controller.close(), 80);
		},
	});
	const active = activate(
		generationAnswering(
			() =>
				new Response(stream, {
					headers: { 'content-type': 'text/event-stream' },
				}),
		),
	);
	const response = await active.fetch(new Request('http://x.local/graphql'));
	expect(await idle(active.drain.whenIdle())).toBe(false);
	await response.text();
	expect(await idle(active.drain.whenIdle())).toBe(true);
});

test('an event stream the client cancels ends its count', async () => {
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(new TextEncoder().encode('data: 1\n\n'));
		},
	});
	const active = activate(
		generationAnswering(
			() =>
				new Response(stream, {
					headers: { 'content-type': 'multipart/mixed' },
				}),
		),
	);
	const response = await active.fetch(new Request('http://x.local/graphql'));
	expect(await idle(active.drain.whenIdle())).toBe(false);
	await response.body?.cancel();
	expect(await idle(active.drain.whenIdle())).toBe(true);
});
