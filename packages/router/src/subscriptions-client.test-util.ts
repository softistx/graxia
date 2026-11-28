import { until } from './supergraph/versions.test-util';

/** What a test client saw of a subscription served by the router. */
export interface Seen {
	/** The `data`/`errors` payload of each event, in order. */
	readonly results: { data?: any; errors?: any[] }[];
	/** Resolves when the stream completed, errored or closed. */
	readonly done: Promise<void>;
	/** Waits for `count` events. */
	events(count: number): Promise<void>;
	/** Leaves: cancels the stream or completes and closes the socket. */
	leave(): Promise<void>;
}

/** Parses the server-sent events of a response as the router's clients do. */
export async function subscribeSse(
	router: { fetch(request: Request): Response | Promise<Response> },
	query: string,
	headers: Record<string, string> = {},
): Promise<Seen> {
	const response = await router.fetch(
		new Request('http://router.local/graphql', {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				accept: 'text/event-stream',
				...headers,
			},
			body: JSON.stringify({ query }),
		}),
	);
	const results: Seen['results'] = [];
	const reader = response.body?.getReader();
	if (!reader) throw new Error('the router sent no body');
	const done = (async () => {
		const decoder = new TextDecoder();
		let buffer = '';
		for (;;) {
			const chunk = await reader.read().catch(() => ({ done: true }) as const);
			if (chunk.done) return;
			buffer += decoder.decode(chunk.value, { stream: true });
			let end = buffer.indexOf('\n\n');
			while (end >= 0) {
				const block = buffer.slice(0, end);
				buffer = buffer.slice(end + 2);
				end = buffer.indexOf('\n\n');
				if (block.includes('event: next')) {
					const data = block.split('\n').find((l) => l.startsWith('data: '));
					if (data) results.push(JSON.parse(data.slice(6)));
				}
				if (block.includes('event: complete')) return;
			}
		}
	})();
	if (!response.headers.get('content-type')?.includes('text/event-stream')) {
		// A refusal before the stream: one JSON result.
		const text = await new Response(response.body).text().catch(() => '');
		if (text) results.push(JSON.parse(text));
	}
	return {
		results,
		done,
		events: (count) => until(() => results.length >= count),
		leave: async () => {
			await reader.cancel().catch(() => {});
		},
	};
}

/** Subscribes over graphql-transport-ws to a router served on `url`. */
export async function subscribeWs(
	url: string,
	query: string,
	extra: { operationName?: string; variables?: Record<string, unknown> } = {},
): Promise<Seen> {
	const socket = new WebSocket(url, 'graphql-transport-ws');
	const results: Seen['results'] = [];
	const finished = Promise.withResolvers<void>();
	const acked = Promise.withResolvers<void>();
	socket.onmessage = (event) => {
		const message = JSON.parse(String(event.data)) as {
			type: string;
			payload?: any;
		};
		if (message.type === 'connection_ack') acked.resolve();
		else if (message.type === 'next') results.push(message.payload);
		else if (message.type === 'error')
			results.push({ data: null, errors: message.payload });
		else if (message.type === 'complete') finished.resolve();
	};
	socket.onclose = () => finished.resolve();
	await new Promise<void>((resolve, reject) => {
		socket.onopen = () => resolve();
		socket.onerror = () => reject(new Error('the socket did not open'));
	});
	socket.send(JSON.stringify({ type: 'connection_init' }));
	await acked.promise;
	socket.send(
		JSON.stringify({
			id: '1',
			type: 'subscribe',
			payload: { query, ...extra },
		}),
	);
	return {
		results,
		done: finished.promise,
		events: (count) => until(() => results.length >= count),
		leave: async () => {
			if (socket.readyState === WebSocket.OPEN) {
				socket.send(JSON.stringify({ id: '1', type: 'complete' }));
				socket.close(1000);
			}
		},
	};
}
