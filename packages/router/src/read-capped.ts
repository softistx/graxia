/**
 * The one byte-capped body reader of the router: a supergraph read from a url,
 * a subgraph response and the body of an in-process subgraph all go through it.
 */

/**
 * The body of `response` as text, read as a stream. A `Content-Length` over
 * `max` throws `tooBig()` at once; any other body (no length, or one that is
 * not a plain decimal number) is counted as it comes and cut, the reader
 * cancelled and never awaited, once it passes `max`. `stopped`, when given, is
 * raced with every read, so a body that never ends can be cut by a signal.
 */
export async function readCapped(
	response: Response,
	max: number,
	tooBig: () => Error,
	stopped?: Promise<never>,
): Promise<string> {
	const declared = response.headers.get('content-length')?.trim() ?? '';
	if (/^\d+$/.test(declared) && Number(declared) > max) {
		void response.body?.cancel().catch(() => {});
		throw tooBig();
	}
	if (response.body === null) return '';
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let total = 0;
	let text = '';
	try {
		for (;;) {
			const step = await (stopped
				? Promise.race([reader.read(), stopped])
				: reader.read());
			if (step.done) return text + decoder.decode();
			total += step.value.byteLength;
			if (total > max) throw tooBig();
			text += decoder.decode(step.value, { stream: true });
		}
	} catch (error) {
		void reader.cancel().catch(() => {});
		throw error;
	}
}
