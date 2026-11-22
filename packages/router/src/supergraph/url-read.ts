import { GraxiaConfigError } from '@softistx/graxia';
import { shown } from '../resolve';
import type { UrlSupergraph } from './source';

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

/** The most redirects a read of the url follows before it gives up. */
export const MAX_REDIRECTS = 5;

/** The checked options of a `{ url }` source: its parsed url, byte cap and plain-http opt-in. */
export function checkUrlOptions(source: UrlSupergraph): {
	parsed: URL;
	cap: number;
	insecureOk: boolean;
} {
	const { url, headers, allowInsecure, maxBytes } = source;
	if (typeof url !== 'string' || !URL.canParse(url))
		throw new GraxiaConfigError(
			`supergraph.url must be an absolute http or https url; got ${shown(url)}.`,
		);
	const parsed = new URL(url);
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
		throw new GraxiaConfigError(
			`supergraph.url must be an http or https url; got ${shown(parsed.protocol)}.`,
		);
	if (allowInsecure !== undefined && typeof allowInsecure !== 'boolean')
		throw new GraxiaConfigError(
			`supergraph.allowInsecure must be true or false; got ${shown(allowInsecure)}.`,
		);
	if (!plainHttpAllowed(parsed, allowInsecure === true))
		throw insecureUrl('supergraph.url', parsed.hostname);
	const cap = maxBytes ?? DEFAULT_MAX_BYTES;
	if (!Number.isSafeInteger(cap) || cap < 1)
		throw new GraxiaConfigError(
			`supergraph.maxBytes must be a whole number of bytes from 1; got ${shown(maxBytes)}.`,
		);
	if (headers !== undefined) {
		try {
			if (typeof headers !== 'object' || headers === null)
				throw new TypeError();
			new Headers(headers);
		} catch {
			throw new GraxiaConfigError(
				'supergraph.headers must be an object of header names and string values the url is sent with.',
			);
		}
	}
	return { parsed, cap, insecureOk: allowInsecure === true };
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/**
 * Fetches `url`, following up to {@link MAX_REDIRECTS} redirects by hand: each
 * `Location` is checked against the plain-http rule BEFORE it is requested,
 * and the custom headers (an `authorization`) are dropped when the origin
 * changes. A redirect with no `Location` is returned as it is.
 */
export async function fetchFollowing(
	url: string,
	options: {
		headers: Headers;
		signal: AbortSignal;
		allowInsecure: boolean;
		label: string;
	},
): Promise<Response> {
	let current = new URL(url);
	let headers = options.headers;
	for (let hops = 0; ; hops += 1) {
		const response = await fetch(current.href, {
			headers,
			signal: options.signal,
			redirect: 'manual',
		});
		const location = response.headers.get('location');
		if (!REDIRECTS.has(response.status) || location === null) return response;
		await response.body?.cancel();
		if (hops >= MAX_REDIRECTS)
			throw new GraxiaConfigError(
				`The router could not read ${options.label}: it redirected more than ${MAX_REDIRECTS} times. Use the final url in supergraph.url; the router keeps serving the supergraph it has.`,
			);
		let next: URL;
		try {
			next = new URL(location, current);
		} catch {
			throw new GraxiaConfigError(
				`The router could not read ${options.label}: it redirected to ${shown(location)}, which is not a url.`,
			);
		}
		if (next.protocol !== 'http:' && next.protocol !== 'https:')
			throw new GraxiaConfigError(
				`The router could not read ${options.label}: it redirected to ${shown(next.protocol)}, which is not http or https.`,
			);
		if (!plainHttpAllowed(next, options.allowInsecure))
			throw insecureUrl(options.label, next.hostname);
		if (next.origin !== current.origin) headers = new Headers();
		current = next;
	}
}
