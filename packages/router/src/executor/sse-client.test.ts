import { describe, expect, test } from 'bun:test';
import { readEvents } from './sse-client';

const never = new Promise<never>(() => {});

/** The events `readEvents` finds in a body sent as `chunks` (strings or raw bytes). */
async function eventsOf(chunks: (string | Uint8Array)[]) {
	const encoder = new TextEncoder();
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			for (const chunk of chunks)
				controller.enqueue(
					typeof chunk === 'string' ? encoder.encode(chunk) : chunk,
				);
			controller.close();
		},
	});
	const found: { event: string; data: string }[] = [];
	for await (const event of readEvents(body, never)) found.push(event);
	return found;
}

describe('readEvents', () => {
	test('reads an event ended by a blank line', async () => {
		expect(await eventsOf(['event: next\ndata: {"a":1}\n\n'])).toEqual([
			{ event: 'next', data: '{"a":1}' },
		]);
	});

	test('does not end an event when a CRLF falls across two chunks', async () => {
		expect(
			await eventsOf([
				'event: next\r\ndata: 1\r',
				'\n\r\nevent: complete\r\ndata:\r\n\r\n',
			]),
		).toEqual([
			{ event: 'next', data: '1' },
			{ event: 'complete', data: '' },
		]);
	});

	test('does not dispatch early on a lone CR at the end of a chunk', async () => {
		expect(await eventsOf(['event: next\ndata: 1\r', '\n', '\n'])).toEqual([
			{ event: 'next', data: '1' },
		]);
	});

	test('joins several data lines with a newline', async () => {
		expect(await eventsOf(['event: next\ndata: a\ndata: b\n\n'])).toEqual([
			{ event: 'next', data: 'a\nb' },
		]);
	});

	test('drops comments and keep-alives', async () => {
		expect(
			await eventsOf([': keep-alive\n\n:\n\nevent: next\n: note\ndata: 1\n\n']),
		).toEqual([{ event: 'next', data: '1' }]);
	});

	test('decodes a UTF-8 character split across chunks', async () => {
		const bytes = new TextEncoder().encode('event: next\ndata: é\n\n');
		const cut = bytes.indexOf(0xc3) + 1;
		expect(await eventsOf([bytes.slice(0, cut), bytes.slice(cut)])).toEqual([
			{ event: 'next', data: 'é' },
		]);
	});

	test('a held CR at the end of the stream ends the line', async () => {
		expect(await eventsOf(['event: complete\ndata:\r\n\r'])).toEqual([
			{ event: 'complete', data: '' },
		]);
	});

	test('reads complete with no data', async () => {
		expect(await eventsOf(['event: complete\ndata:\n\n'])).toEqual([
			{ event: 'complete', data: '' },
		]);
	});

	test('an event cut off before its blank line is not dispatched', async () => {
		expect(await eventsOf(['event: next\ndata: 1\n'])).toEqual([]);
	});
});
