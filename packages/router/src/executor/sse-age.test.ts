import { describe, expect, test } from 'bun:test';
import type { SubgraphTarget, Transport } from './call';
import { openSse } from './sse-client';
import { reconnecting } from './ws';
import { SocketAged } from './ws/state';

const AGED =
	'event: next\ndata: {"errors":[{"message":"The subgraph token has expired.","extensions":{"code":"SUBGRAPH_TOKEN_EXPIRED"}}]}\n\nevent: complete\ndata:\n\n';
const tick = (n: number) => `event: next\ndata: {"data":{"tick":${n}}}\n\n`;

/** A transport that answers each call with the next body as an event stream. */
function transportOf(bodies: string[]): Transport & { calls: number } {
	const send = (async () => {
		send.calls++;
		return new Response(bodies.shift() ?? 'event: complete\ndata:\n\n', {
			headers: { 'content-type': 'text/event-stream' },
		});
	}) as unknown as Transport & { calls: number };
	send.calls = 0;
	return send;
}

const open = (transport: Transport) => {
	const target: SubgraphTarget = {
		subgraph: 'feed',
		url: 'http://feed.test/graphql',
		where: 'at http://feed.test/graphql',
		timeoutMs: 5_000,
		transport,
	};
	return openSse(target, {
		body: '{}',
		headers: new Headers(),
		transport,
		client: undefined,
	});
};

const drain = async (upstream: {
	next(): Promise<IteratorResult<unknown, void>>;
}) => {
	const seen: unknown[] = [];
	for (;;) {
		const step = await upstream.next();
		if (step.done) return seen;
		seen.push(step.value);
	}
};

describe('an event stream that reaches its age limit', () => {
	test('the coded end is not shown: it ends the stream with SocketAged', async () => {
		const upstream = await open(transportOf([tick(1) + AGED]));
		expect((await upstream.next()).done).toBe(false);
		await expect(upstream.next()).rejects.toBeInstanceOf(SocketAged);
	});

	test('the router reopens it and the stream goes on', async () => {
		const transport = transportOf([
			tick(1) + AGED,
			tick(2) + 'event: complete\ndata:\n\n',
		]);
		let reopened = 0;
		const upstream = reconnecting(
			await open(transport),
			async (aged) => {
				expect(aged).toBeInstanceOf(SocketAged);
				reopened++;
				return open(transport);
			},
			0,
		);
		expect(await drain(upstream)).toEqual([
			{ data: { tick: 1 } },
			{ data: { tick: 2 } },
		]);
		expect(reopened).toBe(1);
		expect(transport.calls).toBe(2);
	});

	test('a plain complete is a real end: nothing is reopened', async () => {
		const transport = transportOf([tick(1) + 'event: complete\ndata:\n\n']);
		let reopened = 0;
		const upstream = reconnecting(
			await open(transport),
			async () => {
				reopened++;
				return open(transport);
			},
			0,
		);
		expect(await drain(upstream)).toEqual([{ data: { tick: 1 } }]);
		expect(reopened).toBe(0);
		expect(transport.calls).toBe(1);
	});

	test('another error is shown to the client, not reopened', async () => {
		const other =
			'event: next\ndata: {"errors":[{"message":"x","extensions":{"code":"OTHER"}}]}\n\nevent: complete\ndata:\n\n';
		const upstream = await open(transportOf([other]));
		const step = await upstream.next();
		expect(step.done).toBe(false);
	});

	test('a coded error followed by more data is a plain error, shown to the client', async () => {
		const coded =
			'event: next\ndata: {"errors":[{"message":"x","extensions":{"code":"SUBGRAPH_TOKEN_EXPIRED"}}]}\n\n';
		const upstream = await open(
			transportOf([coded + tick(2) + 'event: complete\ndata:\n\n']),
		);
		const first = await upstream.next();
		expect(first.done).toBe(false);
		expect(
			(first.value as { errors?: readonly unknown[] }).errors,
		).toHaveLength(1);
		expect(await upstream.next()).toEqual({
			done: false,
			value: { data: { tick: 2 } },
		});
	});

	test('a reopening refused with a 401 ends the stream with SUBGRAPH_UNAVAILABLE', async () => {
		const stream = tick(1) + AGED;
		const refusal = new Response(
			'{"errors":[{"message":"no","extensions":{"code":"SUBGRAPH_TOKEN_INVALID"}}]}',
			{ status: 401, headers: { 'content-type': 'application/json' } },
		);
		let calls = 0;
		const transport = (async () =>
			calls++ === 0
				? new Response(stream, {
						headers: { 'content-type': 'text/event-stream' },
					})
				: refusal) as unknown as Transport;
		const target: SubgraphTarget = {
			subgraph: 'feed',
			url: 'http://feed.test/graphql',
			where: 'at http://feed.test/graphql',
			timeoutMs: 5_000,
			transport,
		};
		const request = {
			body: '{}',
			headers: new Headers(),
			transport,
			client: undefined,
		};
		const upstream = reconnecting(
			await openSse(target, request),
			(_aged) => openSse(target, { ...request, reopening: true }),
			0,
		);
		expect((await upstream.next()).done).toBe(false);
		const failure = await upstream.next().catch((error) => error);
		expect(failure).toBeInstanceOf(SocketAged);
		expect((failure as SocketAged).cause).toMatchObject({
			code: 'SUBGRAPH_UNAVAILABLE',
		});
	});
});
