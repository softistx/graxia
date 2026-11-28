import { SubgraphError } from '../errors';
import { DEFAULT_SUBGRAPH_MAX_RESPONSE_BYTES } from '../options';
import type { SubgraphTarget, Transport } from './call';
import {
	asResult,
	messageTooBig,
	readResult,
	type SubgraphResult,
} from './response';
import { DONE, type Link, link, type Upstream } from './upstream';
import { SocketAged } from './ws/state';

/** One server-sent event: its `event` name and its `data` lines joined. */
interface SseEvent {
	readonly event: string;
	readonly data: string;
}

/**
 * The events of a `text/event-stream` body, as the graphql-sse "distinct
 * connections" mode frames them: `event: next` with a JSON `data` line,
 * `event: complete` to end. Comments (keep-alives) are dropped. An event is
 * ended by a blank line, with `\n`, `\r\n` or `\r` line ends. One event holds
 * at most `max` bytes (its lines, line ends not counted, and the unfinished
 * line being read): more throws `tooBig()` and closes the body.
 */
export async function* readEvents(
	body: ReadableStream<Uint8Array>,
	stopped: Promise<never>,
	max: number = DEFAULT_SUBGRAPH_MAX_RESPONSE_BYTES,
	tooBig: () => Error = () => new Error('SSE event over the limit'),
): AsyncGenerator<SseEvent, void> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let event = '';
	let data: string[] = [];
	// The bytes of the lines of the event being read, and of the unfinished line (kept in pieces: only new text is scanned).
	let size = 0;
	let pending: string[] = [];
	let pendingBytes = 0;
	// A chunk ended with `\r`: a `\n` that opens the next one is the other half of its CRLF.
	let skipLf = false;
	try {
		for (;;) {
			const chunk = await Promise.race([reader.read(), stopped]);
			if (chunk.done) return;
			let text = decoder.decode(chunk.value, { stream: true });
			if (skipLf && text !== '') {
				skipLf = false;
				if (text.startsWith('\n')) text = text.slice(1);
			}
			let from = 0;
			for (const end of text.matchAll(/\r\n|\n|\r/g)) {
				const line = pending.join('') + text.slice(from, end.index);
				pending = [];
				pendingBytes = 0;
				from = end.index + end[0].length;
				skipLf = end[0] === '\r' && from === text.length;
				size += Buffer.byteLength(line);
				if (size > max) throw tooBig();
				if (line === '') {
					if (event !== '' || data.length > 0)
						yield { event: event || 'message', data: data.join('\n') };
					event = '';
					data = [];
					size = 0;
				} else if (line.startsWith('event:')) event = line.slice(6).trim();
				else if (line.startsWith('data:'))
					data.push(line.slice(5).replace(/^ /, ''));
			}
			// The unfinished line counts too: no blank line, or no line end, never grows past the cap.
			if (from < text.length) {
				const rest = text.slice(from);
				pending.push(rest);
				pendingBytes += Buffer.byteLength(rest);
				if (size + pendingBytes > max) throw tooBig();
			}
		}
	} finally {
		await reader.cancel().catch(() => {});
	}
}

/** The result a `next` event carries, or the {@link SubgraphError} that says it is not one. */
function resultOf(text: string, subgraph: string): SubgraphResult {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		parsed = undefined;
	}
	const result = asResult(parsed);
	if (result) return result;
	throw new SubgraphError(
		'SUBGRAPH_BAD_RESPONSE',
		subgraph,
		`The ${subgraph} subgraph sent an event that is not a GraphQL response.`,
	);
}

/** The code `subgraphAuth` ends a stream with at its age limit (the code of an expired token). */
const AGE_CODE = 'SUBGRAPH_TOKEN_EXPIRED';

/** Whether a result is the age-limit end of a stream: its first error carries {@link AGE_CODE}. */
function isAgeEnd(result: SubgraphResult): boolean {
	const first = result.errors?.[0] as
		| { extensions?: { code?: unknown } }
		| undefined;
	return first?.extensions?.code === AGE_CODE;
}

/** What {@link openSse} sends. */
export interface SseRequest {
	readonly body: string;
	readonly headers: Headers;
	/** What sends it: the target's transport, or the one a hook set. */
	readonly transport: Transport;
	/** Aborted when the client leaves. */
	readonly client: AbortSignal | undefined;
	/** A reopening: an answer that is not an event stream is a refusal (`SUBGRAPH_UNAVAILABLE`), not a result. */
	readonly reopening?: boolean | undefined;
	/** Told the signal of the opening (cut by the timeout, the client, or the upstream closing) as soon as it exists. */
	readonly opening?: ((signal: AbortSignal) => void) | undefined;
}

/** The upstream of an answer that is not an event stream: the subgraph's refusal, as the only result. */
async function refusal(
	target: SubgraphTarget,
	response: Response,
	open: Link,
	reopening: boolean | undefined,
): Promise<Upstream> {
	const { subgraph } = target;
	const { status } = response;
	// A refusal before the first event: a GraphQL body (or a failure to name).
	try {
		const refused = await readResult(
			response,
			subgraph,
			target.maxResponseBytes,
		);
		if (reopening)
			throw new SubgraphError(
				'SUBGRAPH_UNAVAILABLE',
				subgraph,
				`The ${subgraph} subgraph refused to reopen the subscription (HTTP ${status}).`,
				{ cause: refused },
			);
		const once = [refused][Symbol.iterator]();
		return {
			status,
			headers: response.headers,
			next: async () => once.next() as IteratorResult<SubgraphResult, void>,
			close: async () => open.abort(),
		};
	} finally {
		open.abort();
	}
}

/** The upstream over the events of an open event stream. */
function streamOf(
	target: SubgraphTarget,
	response: Response,
	body: ReadableStream<Uint8Array>,
	open: Link,
	aborted: Promise<never>,
): Upstream {
	const { subgraph } = target;
	const max = target.maxResponseBytes ?? DEFAULT_SUBGRAPH_MAX_RESPONSE_BYTES;
	const events = readEvents(body, aborted, max, () =>
		messageTooBig(subgraph, 'event', max),
	);
	let closed = false;
	// An event read ahead to tell the age end from a coded error followed by more data.
	let held: SseEvent | undefined;
	const read = async (): Promise<SseEvent | undefined> => {
		if (held) {
			const event = held;
			held = undefined;
			return event;
		}
		const step = await events.next();
		return step.done ? undefined : step.value;
	};
	/** Whether the stream ends (or completes) right after the event just read; anything else is kept for the next read. */
	const endsAfter = async (): Promise<boolean> => {
		const after = await read();
		if (after === undefined || after.event === 'complete') return true;
		held = after;
		return false;
	};
	return {
		status: response.status,
		headers: response.headers,
		async next() {
			if (closed) return DONE;
			try {
				for (;;) {
					const event = await read();
					if (!event) throw closedEarly(subgraph);
					if (event.event === 'complete') return DONE;
					if (event.event === 'next') {
						const result = resultOf(event.data, subgraph);
						// The subgraph's age limit: a coded result that the `complete` follows. The stream is replaced, not shown.
						if (isAgeEnd(result) && (await endsAfter())) {
							closed = true;
							open.abort();
							await events.return().catch(() => {});
							throw new SocketAged(
								subgraph,
								`The ${subgraph} subgraph ended the subscription at its age limit.`,
							);
						}
						return { done: false, value: result };
					}
				}
			} catch (error) {
				if (error instanceof SocketAged) throw error;
				if (closed) return DONE;
				throw open.explain(error, () => closedEarly(subgraph, error));
			}
		},
		async close() {
			closed = true;
			open.abort();
			await events.return().catch(() => {});
		},
	};
}

/**
 * Opens a subscription over server-sent events: one `POST` whose answer stays
 * open. An answer that is not an event stream is the subgraph refusing the
 * subscription (a GraphQL error body): it comes as the only result. The
 * target's `timeoutMs` covers the answer's headers; its `maxResponseBytes`
 * bounds each event.
 */
export async function openSse(
	target: SubgraphTarget,
	{ body, headers, transport, client, reopening, opening }: SseRequest,
): Promise<Upstream> {
	const { subgraph } = target;
	const open = link(target, client);
	opening?.(open.signal);
	const aborted = new Promise<never>((_, reject) =>
		open.signal.addEventListener('abort', () => reject(open.signal.reason), {
			once: true,
		}),
	);
	aborted.catch(() => {});
	let response: Response;
	try {
		response = await transport(target.url, {
			method: 'POST',
			headers: Object.fromEntries(headers),
			body,
			signal: open.signal,
		});
	} catch (error) {
		open.abort();
		throw open.explain(
			error,
			() =>
				new SubgraphError(
					'SUBGRAPH_UNAVAILABLE',
					subgraph,
					`The ${subgraph} subgraph could not be reached ${target.where}.`,
					{ cause: error },
				),
		);
	}
	open.established();
	const type = response.headers.get('content-type') ?? '';
	if (!type.toLowerCase().startsWith('text/event-stream') || !response.body)
		return refusal(target, response, open, reopening);
	return streamOf(target, response, response.body, open, aborted);
}

function closedEarly(subgraph: string, cause?: unknown): SubgraphError {
	return new SubgraphError(
		'SUBGRAPH_UNAVAILABLE',
		subgraph,
		`The ${subgraph} subgraph closed the subscription before completing it.`,
		{ cause },
	);
}
