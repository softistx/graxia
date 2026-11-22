import { describe, expect, test } from 'bun:test';
import { createDevEvents } from './events';

describe('createDevEvents', () => {
	test('answers its own path only, and GET only', () => {
		const events = createDevEvents('/__e');
		expect(events.handle(new Request('http://x/other'))).toBeUndefined();
		const refused = events.handle(
			new Request('http://x/__e', { method: 'POST' }),
		);
		expect(refused?.status).toBe(405);
		expect(refused?.headers.get('allow')).toBe('GET');
		events.close();
	});

	test('a client reads the status first, then each event', async () => {
		const events = createDevEvents('/__e');
		events.start('abc');
		const response = events.handle(new Request('http://x/__e'));
		const reader = (
			response as Response
		).body?.getReader() as ReadableStreamDefaultReader<Uint8Array>;
		const read = async () =>
			new TextDecoder().decode((await reader.read()).value);
		expect(await read()).toContain(
			'event: status\ndata: {"state":"ok","id":"abc"}',
		);
		events.publish({ type: 'reloaded', id: 'def' });
		expect(await read()).toContain('event: reloaded');
		await reader.cancel();
		events.close();
	});
});
