import { describe, expect, test } from 'bun:test';
import type { TransportResponse } from '@graphiql/toolkit';
import { buildTransport, NO_SUBSCRIPTIONS } from './transport';

const URL_ = 'http://localhost/graphql';

interface Call {
	url: string;
	init: RequestInit;
}

function stubFetch(respond: () => Response): {
	calls: Call[];
	fetch: typeof fetch;
} {
	const calls: Call[] = [];
	const impl = async (input: RequestInfo | URL, init?: RequestInit) => {
		calls.push({ url: String(input), init: init ?? {} });
		return respond();
	};
	return { calls, fetch: impl as unknown as typeof fetch };
}

const json = (body: unknown, headers: Record<string, string> = {}) =>
	new Response(JSON.stringify(body), {
		headers: { 'content-type': 'application/json', ...headers },
	});

function sseResponse(events: string[]): Response {
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			const encoder = new TextEncoder();
			for (const event of events) controller.enqueue(encoder.encode(event));
			controller.close();
		},
	});
	return new Response(body, {
		headers: { 'content-type': 'text/event-stream' },
	});
}

async function first<T>(iterable: AsyncIterable<T>): Promise<T | undefined> {
	for await (const item of iterable) return item;
	return undefined;
}

describe('buildTransport: queries', () => {
	test('one POST application/json, no OPTIONS', async () => {
		const { calls, fetch } = stubFetch(() => json({ data: { a: 1 } }));
		const transport = buildTransport({ subscriptions: false }, URL_, { fetch });
		const sent = transport.send({ query: '{ a }' });
		const response =
			'then' in sent ? await sent : await first<TransportResponse>(sent);
		expect(calls).toHaveLength(1);
		expect(calls[0]?.init.method).toBe('POST');
		expect(new Headers(calls[0]?.init.headers).get('content-type')).toContain(
			'application/json',
		);
		expect(response?.status).toBe(200);
	});

	test('an Allow: GET answer cannot make it send a GET', async () => {
		const { calls, fetch } = stubFetch(() =>
			json({ data: {} }, { allow: 'GET, POST' }),
		);
		const transport = buildTransport({ subscriptions: false }, URL_, { fetch });
		for (const query of ['{ a }', '{ b }']) {
			const sent = transport.send({ query });
			if ('then' in sent) await sent;
			else await first(sent);
		}
		expect(calls.map((call) => call.init.method)).toEqual(['POST', 'POST']);
		expect(transport.supportedMethods).toEqual(['POST']);
	});
});

describe('buildTransport: sse', () => {
	test('a subscription keeps the editor headers and reports status', async () => {
		const { calls, fetch } = stubFetch(() =>
			sseResponse([
				'event: next\ndata: {"data":{"n":1}}\n\n',
				'event: complete\ndata:\n\n',
			]),
		);
		const transport = buildTransport({ subscriptions: 'sse' }, URL_, {
			fetch,
		});
		const sent = transport.send({
			query: 'subscription { n }',
			headers: { authorization: 'Bearer x' },
		});
		const events: TransportResponse[] = [];
		if (!('then' in sent)) for await (const event of sent) events.push(event);
		expect(new Headers(calls[0]?.init.headers).get('authorization')).toBe(
			'Bearer x',
		);
		expect(calls[0]?.init.method).toBe('POST');
		expect(events).toHaveLength(1);
		expect(events[0]).toMatchObject({
			ok: true,
			method: 'POST',
			status: 200,
			body: { data: { n: 1 } },
		});
	});

	test('return() aborts the request', async () => {
		const { calls, fetch } = stubFetch(() =>
			sseResponse(['event: next\ndata: {"data":{"n":1}}\n\n']),
		);
		const transport = buildTransport({ subscriptions: 'sse' }, URL_, {
			fetch,
		});
		const sent = transport.send({ query: 'subscription { n }' });
		if ('then' in sent) throw new Error('expected a stream');
		const iterator = sent[Symbol.asyncIterator]();
		await iterator.next();
		await iterator.return?.();
		const signal = calls[0]?.init.signal as AbortSignal;
		expect(signal.aborted).toBe(true);
	});
});

describe('buildTransport: ws and http', () => {
	test('ws iterates the client and never fetches', async () => {
		const { calls, fetch } = stubFetch(() => json({}));
		const seen: unknown[] = [];
		const wsClient = {
			iterate(request: unknown) {
				seen.push(request);
				return (async function* () {
					yield { data: { n: 1 } };
				})();
			},
		};
		const transport = buildTransport({ subscriptions: 'ws' }, URL_, {
			fetch,
			wsClient,
		});
		const sent = transport.send({
			query: 'subscription S { n }',
			operationName: 'S',
			variables: { v: 1 },
		});
		const event = 'then' in sent ? undefined : await first(sent);
		expect(event?.body).toEqual({ data: { n: 1 } });
		expect(seen).toEqual([
			{
				query: 'subscription S { n }',
				variables: { v: 1 },
				operationName: 'S',
				extensions: undefined,
			},
		]);
		expect(calls).toHaveLength(0);
	});

	test('without subscriptions, one is refused with the graxia message', async () => {
		const { fetch } = stubFetch(() => json({}));
		const transport = buildTransport({ subscriptions: false }, URL_, { fetch });
		const sent = transport.send({ query: 'subscription { n }' });
		if ('then' in sent) throw new Error('expected a stream');
		expect(first(sent)).rejects.toThrow(NO_SUBSCRIPTIONS);
	});
});
