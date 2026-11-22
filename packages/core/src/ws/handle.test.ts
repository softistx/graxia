import { describe, expect, test } from 'bun:test';
import { definePlugin } from '../plugins/define';
import { type WebSocketHandle, webSocketKey } from './handle';
import { raw, start, until } from './ws.test-util';

describe('webSocketKey', () => {
	test('a plugin closes the socket of its operation, with its code and reason', async () => {
		const handles: (WebSocketHandle | undefined)[] = [];
		const { url } = start({
			plugins: [
				definePlugin<unknown>()({
					name: 'closer',
					onParams({ state }) {
						const handle = state.get(webSocketKey);
						handles.push(handle);
						handle?.close(4403, 'plugin said so');
					},
				}),
			],
		});
		const socket = raw(url);
		await socket.init();
		await socket.send({
			id: '1',
			type: 'subscribe',
			payload: { query: '{ hello }' },
		});
		expect(await socket.closed).toEqual({
			code: 4403,
			reason: 'plugin said so',
		});
		expect(handles).toHaveLength(1);
	});

	test('its signal aborts when the socket closes', async () => {
		let signal: AbortSignal | undefined;
		const { url } = start({
			plugins: [
				definePlugin<unknown>()({
					name: 'watcher',
					onParams({ state }) {
						signal = state.get(webSocketKey)?.signal;
					},
				}),
			],
		});
		const socket = raw(url);
		await socket.init();
		await socket.send({
			id: '1',
			type: 'subscribe',
			payload: { query: 'subscription { tick }' },
		});
		await until(() => signal !== undefined);
		expect(signal?.aborted).toBe(false);
		socket.socket.close();
		await until(() => signal?.aborted === true);
		expect(signal?.aborted).toBe(true);
	});

	test('there is none over HTTP', async () => {
		const seen: unknown[] = [];
		const { server } = start({
			plugins: [
				definePlugin<unknown>()({
					name: 'probe',
					onParams({ state }) {
						seen.push(state.get(webSocketKey));
					},
				}),
			],
		});
		await fetch(`http://localhost:${server.port}/graphql`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ query: '{ hello }' }),
		});
		expect(seen).toEqual([undefined]);
	});
});
