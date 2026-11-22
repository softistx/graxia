/** One reason a recomposition failed, as the terminal prints it and the event stream carries it. */
export interface DevError {
	/** The composer's code, or `SUBGRAPH_SDL` for an SDL that could not be read, `SUPERGRAPH_REFUSED` for one the router would not serve. */
	readonly code: string;
	readonly message: string;
	readonly fix: string;
	readonly subgraph?: string;
	readonly file?: string;
	readonly line?: number;
	readonly column?: number;
}

/** What the dev event stream says. */
export type DevEvent =
	| { readonly type: 'reloaded'; readonly id: string }
	| { readonly type: 'recovered'; readonly id: string }
	| {
			readonly type: 'error';
			readonly errors: readonly DevError[];
			/** What the terminal printed for them. */
			readonly text: string;
	  };

/** The first thing a client reads: where the supergraph stands now. */
type Status =
	| { readonly state: 'ok'; readonly id: string }
	| {
			readonly state: 'error';
			readonly errors: readonly DevError[];
			readonly text: string;
	  };

/** The dev event stream: server-sent events at one path, to every client connected. */
export interface DevEvents {
	readonly path: string;
	/** The answer for a request to the stream's path; `undefined` for any other path. */
	handle(request: Request): Response | undefined;
	/** Sends an event to every client and remembers it for the `status` the next client reads. */
	publish(event: DevEvent): void;
	/** Sets the status a client reads first, with no event. */
	start(id: string): void;
	/** Ends every stream. */
	close(): void;
}

const KEEP_ALIVE_MS = 12_000;

/** The wire form of one event. */
export function frame(name: string, data: unknown): string {
	return `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * Creates the dev event stream at `path`. A client first reads `status` (the
 * supergraph that serves, or the errors of the last failed recomposition),
 * then each `reloaded`, `error` and `recovered` as it happens, with a comment
 * every 12 seconds to keep the connection open.
 */
export function createDevEvents(path: string): DevEvents {
	const clients = new Set<ReadableStreamDefaultController<string>>();
	let status: Status | undefined;
	const send = (text: string) => {
		for (const client of clients) {
			try {
				client.enqueue(text);
			} catch {
				clients.delete(client);
			}
		}
	};
	const timer = setInterval(() => send(': keep-alive\n\n'), KEEP_ALIVE_MS);
	timer.unref();
	return {
		path,
		handle(request) {
			if (new URL(request.url).pathname !== path) return undefined;
			if (request.method !== 'GET')
				return new Response(null, {
					status: 405,
					headers: { allow: 'GET' },
				});
			let self: ReadableStreamDefaultController<string> | undefined;
			const body = new ReadableStream<string>({
				start(controller) {
					self = controller;
					clients.add(controller);
					if (status) controller.enqueue(frame('status', status));
				},
				cancel() {
					if (self) clients.delete(self);
				},
			}).pipeThrough(new TextEncoderStream());
			return new Response(body, {
				headers: {
					'content-type': 'text/event-stream',
					'cache-control': 'no-store',
					connection: 'keep-alive',
				},
			});
		},
		start(id) {
			status = { state: 'ok', id };
		},
		publish(event) {
			status =
				event.type === 'error'
					? { state: 'error', errors: event.errors, text: event.text }
					: { state: 'ok', id: event.id };
			send(frame(event.type, event));
		},
		close() {
			clearInterval(timer);
			for (const client of clients) {
				try {
					client.close();
				} catch {
					// Already closed by its client.
				}
			}
			clients.clear();
		},
	};
}
