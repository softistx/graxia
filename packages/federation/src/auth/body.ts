/**
 * The bytes of a request's body, read from a clone so the request stays
 * readable. `undefined` when the body is over `max` bytes: by its
 * `content-length`, else as soon as the bytes read pass it.
 */
export async function readBody(
	request: Request,
	max: number,
): Promise<Uint8Array | undefined> {
	const declared = Number(request.headers.get('content-length') ?? '0');
	if (declared > max) return undefined;
	const stream = request.clone().body;
	if (!stream) return new Uint8Array(0);
	const reader = stream.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > max) {
			await reader.cancel();
			return undefined;
		}
		chunks.push(value);
	}
	const body = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		body.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return body;
}
