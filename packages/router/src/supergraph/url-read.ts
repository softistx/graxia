import { GraxiaConfigError } from '@softistx/graxia';

/** The largest supergraph body the router reads from a url: 10 MiB. */
export const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Whether a url may be read over plain http: a loopback host, or `allowInsecure`. */
export function plainHttpAllowed(url: URL, allowInsecure: boolean): boolean {
	return (
		url.protocol !== 'http:' || allowInsecure || LOCAL_HOSTS.has(url.hostname)
	);
}

/** The refusal of a plain http url outside localhost; `where` says what it was read from. */
export function insecureUrl(where: string, host: string): GraxiaConfigError {
	return new GraxiaConfigError(
		`${where} is plain http on "${host}": the supergraph decides where signed calls and propagated headers go, so it is read over https. Use an https url, or set supergraph.allowInsecure: true for a network you trust (localhost is always allowed).`,
	);
}

function tooBig(label: string, maxBytes: number): GraxiaConfigError {
	return new GraxiaConfigError(
		`The router could not read ${label}: the body is over supergraph.maxBytes (${maxBytes} bytes). Raise supergraph.maxBytes if the supergraph is that large, or check that the url answers an SDL; the router keeps serving the supergraph it has.`,
	);
}

/**
 * The body of `response` as text, read as a stream: a `Content-Length` over
 * `maxBytes` fails at once, and so does a body that grows past it (the stream
 * is cancelled). Throws a `GraxiaConfigError` for the cap.
 */
export async function readCapped(
	response: Response,
	maxBytes: number,
	label: string,
): Promise<string> {
	const length = Number(response.headers.get('content-length'));
	if (Number.isFinite(length) && length > maxBytes) {
		await response.body?.cancel();
		throw tooBig(label, maxBytes);
	}
	if (response.body === null) return '';
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > maxBytes) {
			await reader.cancel();
			throw tooBig(label, maxBytes);
		}
		chunks.push(value);
	}
	return new TextDecoder().decode(Buffer.concat(chunks));
}
