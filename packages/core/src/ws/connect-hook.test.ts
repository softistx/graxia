import { describe, expect, test } from 'bun:test';
import { exposedError } from '../errors/exposed';
import { definePlugin } from '../plugins/define';
import { raw, start, until } from './ws.test-util';

describe('the onConnect plugin hook', () => {
	test('refuse() closes 4401 before the acknowledgement; the option and later plugins do not run', async () => {
		const seen: string[] = [];
		const gate = definePlugin({
			name: 'gate',
			onConnect: ({ connectionParams, refuse }) => {
				seen.push('gate');
				if (
					(connectionParams as { token?: string } | undefined)?.token !== 'ok'
				)
					refuse();
			},
		});
		const later = definePlugin({
			name: 'later',
			onConnect: () => void seen.push('later'),
		});
		const { url } = start({
			plugins: [gate, later],
			subscriptions: { ws: { onConnect: () => void seen.push('option') } },
		});
		const refused = raw(url);
		await refused.send({ type: 'connection_init', payload: { token: 'no' } });
		expect(await refused.closed).toMatchObject({
			code: 4401,
			reason: 'Unauthorized',
		});
		expect(seen).toEqual(['gate']);
	});

	test('an accepted socket sees the payload, the request and the state, then the option runs', async () => {
		const seen: unknown[] = [];
		const plugin = definePlugin({
			name: 'look',
			onConnect: ({ connectionParams, request, state, serverContext }) => {
				seen.push(
					connectionParams,
					request.headers.get('upgrade'),
					typeof state.set,
					typeof serverContext,
				);
			},
		});
		const { url } = start({
			plugins: [plugin],
			subscriptions: { ws: { onConnect: () => ({ hi: 1 }) } },
		});
		const socket = raw(url);
		expect(await socket.init({ token: 'ok' })).toEqual({
			type: 'connection_ack',
			payload: { hi: 1 },
		});
		expect(seen).toEqual([{ token: 'ok' }, 'websocket', 'function', 'object']);
	});

	test('a connection_init with no payload gives undefined; an async hook is awaited', async () => {
		const seen: unknown[] = [];
		const plugin = definePlugin({
			name: 'slow',
			onConnect: async ({ connectionParams }) => {
				await Promise.resolve();
				seen.push(connectionParams);
			},
		});
		const { url } = start({ plugins: [plugin] });
		const socket = raw(url);
		await socket.send({ type: 'connection_init' });
		expect((await socket.next()).type).toBe('connection_ack');
		expect(seen).toEqual([undefined]);
	});

	test('an exposed error closes 4403, any other error 1011', async () => {
		const plugin = definePlugin({
			name: 'throws',
			onConnect: ({ connectionParams }) => {
				if (
					(connectionParams as { kind?: string } | undefined)?.kind ===
					'exposed'
				)
					throw exposedError('FORBIDDEN', 'no');
				throw new Error('boom');
			},
		});
		const { url } = start({ plugins: [plugin] });
		const exposed = raw(url);
		await exposed.send({
			type: 'connection_init',
			payload: { kind: 'exposed' },
		});
		expect((await exposed.closed).code).toBe(4403);
		const unexpected = raw(url);
		await unexpected.send({ type: 'connection_init', payload: { kind: 'x' } });
		expect((await unexpected.closed).code).toBe(1011);
	});

	test('a hook that never settles closes the socket on connectionInitWaitTimeout', async () => {
		const plugin = definePlugin({
			name: 'hang',
			onConnect: () => new Promise<void>(() => {}),
		});
		const { url } = start({
			plugins: [plugin],
			subscriptions: { ws: { connectionInitWaitTimeout: 100 } },
		});
		const socket = raw(url);
		await socket.send({ type: 'connection_init' });
		expect(await socket.closed).toMatchObject({
			code: 4408,
			reason: 'Connection initialisation timeout',
		});
	});

	test('a refused socket never counts as acknowledged: onDisconnect does not run', async () => {
		let disconnects = 0;
		const plugin = definePlugin({
			name: 'no',
			onConnect: ({ refuse }) => refuse(),
		});
		const { url } = start({
			plugins: [plugin],
			subscriptions: { ws: { onDisconnect: () => void disconnects++ } },
		});
		const refused = raw(url);
		await refused.send({ type: 'connection_init' });
		await refused.closed;
		await until(() => true);
		expect(disconnects).toBe(0);
	});
});
