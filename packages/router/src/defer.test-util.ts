/** One payload of an incremental response and when it arrived, in milliseconds since the request. */
export interface Payload {
	readonly at: number;
	readonly body: Record<string, any>;
}

/** The `Accept` of each incremental format. */
export const ACCEPT = {
	multipart: 'multipart/mixed;deferSpec=20220824, application/json',
	sse: 'text/event-stream',
} as const;

/** A GraphQL `POST` to a router, asking for an incremental format. */
export function incrementalRequest(
	query: string,
	format: keyof typeof ACCEPT,
	signal?: AbortSignal,
): Request {
	return new Request('http://router.test/graphql', {
		method: 'POST',
		headers: { 'content-type': 'application/json', accept: ACCEPT[format] },
		body: JSON.stringify({ query }),
		...(signal ? { signal } : {}),
	});
}

/** The JSON of the complete frames in `text`: multipart parts or SSE `next` events. */
function framesOf(text: string, format: keyof typeof ACCEPT): string[] {
	if (format === 'sse')
		return text
			.split('\n\n')
			.filter((frame) => frame.startsWith('event: next'))
			.map((frame) => frame.split('data: ')[1] ?? '');
	return text
		.split('\r\n---')
		.map((part) => part.split(/\r?\n\r?\n/)[1]?.trim() ?? '')
		.filter((json) => json.startsWith('{'));
}

/**
 * Reads a response to its end, noting when each payload became complete.
 * Frames are cut at their delimiter, so a payload counts once it is whole.
 */
export async function readPayloads(
	response: Response,
	format: keyof typeof ACCEPT,
	start = performance.now(),
): Promise<Payload[]> {
	// An operation with nothing left to stream answers as plain JSON, even to a
	// client that accepts a stream.
	if (response.headers.get('content-type')?.startsWith('application/json'))
		return [{ at: performance.now() - start, body: await response.json() }];
	const reader = (response.body as ReadableStream<Uint8Array>).getReader();
	const decoder = new TextDecoder();
	const payloads: Payload[] = [];
	let text = '';
	let seen = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (value) text += decoder.decode(value, { stream: true });
		const frames = framesOf(text, format);
		for (; seen < frames.length; seen++) {
			try {
				payloads.push({
					at: performance.now() - start,
					body: JSON.parse(frames[seen] as string),
				});
			} catch (error) {
				// A frame cut short may complete with the next chunk; one the stream
				// ended on is malformed.
				if (done)
					throw new Error(`malformed ${format} frame: ${frames[seen]}`, {
						cause: error,
					});
				break;
			}
		}
		if (done) return payloads;
	}
}
