import { GraxiaConfigError } from '@softistx/graxia';
import { MAX_TIMER_MS } from '../internal';
import { shown } from '../resolve';
import {
	DEFAULT_MAX_BYTES,
	insecureUrl,
	plainHttpAllowed,
	readCapped,
} from './url-read';

/** How long a read of the url may take: 30 seconds. */
const URL_TIMEOUT_MS = 30_000;

/** The delay between the last change of a file and its reload: 100 milliseconds. */
export const DEFAULT_DEBOUNCE_MS = 100;

/** The interval between two polls of a url: 10 seconds. */
export const DEFAULT_POLL_MS = 10_000;

/** The time the old supergraph has to finish its requests after a swap: 30 seconds. */
export const DEFAULT_DRAIN_MS = 30_000;

/** A supergraph SDL kept in a file the router watches. */
export interface FileSupergraph {
	/** The path of the SDL file (relative paths are read from the working directory). */
	file: string;
	/**
	 * Whether the router reloads the file when it changes: `true` by default.
	 * `{ debounceMs }` sets the quiet time that has to follow the last change
	 * before the file is read (100 by default); `false` reloads only on
	 * `router.reload()`.
	 */
	watch?: boolean | { debounceMs?: number };
}

/** A supergraph SDL served over HTTP that the router polls. */
export interface UrlSupergraph {
	/** The `http:` or `https:` url that answers the SDL. */
	url: string;
	/**
	 * The interval between two polls, in milliseconds: 10 000 by default;
	 * `0` turns polling off (`router.reload()` still reads the url). A poll
	 * sends `If-None-Match` with the last `ETag`, so an unchanged supergraph
	 * costs a `304`.
	 */
	pollMs?: number;
	/** Headers sent with every read (an `authorization` for a registry). */
	headers?: Readonly<Record<string, string>>;
	/**
	 * Whether a plain `http:` url is accepted outside localhost: `false` by
	 * default, so the supergraph (where signed calls and propagated headers
	 * go) is read over https. `localhost`, `127.0.0.1` and `::1` are always
	 * accepted.
	 */
	allowInsecure?: boolean;
	/**
	 * The largest body read, in bytes: 10 485 760 (10 MiB) by default. A
	 * longer body (or a `Content-Length` over it) is refused and the router
	 * keeps serving the supergraph it has.
	 */
	maxBytes?: number;
}

/** Where the supergraph SDL comes from: the SDL itself, a file or a url. */
export type SupergraphSource = string | FileSupergraph | UrlSupergraph;

/** `reload`: what happens to the supergraph that a swap replaces. */
export interface ReloadOptions {
	/**
	 * How long the supergraph a swap replaces keeps serving what started on
	 * it, in milliseconds: its requests finish on their schema, and its
	 * sockets and streams are ended with `1001` at the end. 30 000 by default.
	 */
	drainMs?: number;
}

/** One read of a source: its SDL, and what to do once that SDL is served. */
export interface Fetched {
	readonly sdl: string;
	/** Called when the SDL is the one served: a url then remembers its `ETag`. */
	confirm(): void;
}

/** What makes a source read again. */
export type Schedule =
	| {
			readonly kind: 'watch';
			readonly path: string;
			readonly debounceMs: number;
	  }
	| { readonly kind: 'poll'; readonly everyMs: number };

/** A supergraph the router reads again when it changes. */
export interface Source {
	/** What error messages call it: `the supergraph file "x"`. */
	readonly label: string;
	/** Reads it; `undefined` when the source says it did not change since the SDL last confirmed. */
	read(cancelled: AbortSignal): Promise<Fetched | undefined>;
	/** When it is read again without a call to `reload`; `undefined` for neither a watcher nor a poller. */
	readonly schedule: Schedule | undefined;
}

function whole(value: unknown, option: string, min: number): number {
	if (
		!Number.isInteger(value) ||
		(value as number) < min ||
		(value as number) > MAX_TIMER_MS
	)
		throw new GraxiaConfigError(
			`${option} must be a whole number of milliseconds from ${min} to ${MAX_TIMER_MS}; got ${shown(value)}.`,
		);
	return value as number;
}

/** The `reload.drainMs` option: a whole number of milliseconds from 0, {@link DEFAULT_DRAIN_MS} by default. */
export function drainOf(reload: ReloadOptions | undefined): number {
	if (reload === undefined || reload.drainMs === undefined)
		return DEFAULT_DRAIN_MS;
	return whole(reload.drainMs, 'reload.drainMs', 0);
}

function fileSource(source: FileSupergraph): Source {
	const { file, watch } = source;
	if (typeof file !== 'string' || file.trim() === '')
		throw new GraxiaConfigError(
			`supergraph.file must be the path of the SDL file; got ${shown(file)}.`,
		);
	const label = `the supergraph file ${JSON.stringify(file)}`;
	const debounceMs =
		typeof watch === 'object' && watch.debounceMs !== undefined
			? whole(watch.debounceMs, 'supergraph.watch.debounceMs', 0)
			: DEFAULT_DEBOUNCE_MS;
	return {
		label,
		schedule:
			watch === false ? undefined : { kind: 'watch', path: file, debounceMs },
		async read() {
			let sdl: string;
			try {
				sdl = await Bun.file(file).text();
			} catch (cause) {
				throw new GraxiaConfigError(
					`The router could not read ${label}: ${(cause as Error).message} Check the path, and that the process can read the file.`,
					{ cause },
				);
			}
			if (sdl.trim() === '')
				throw new GraxiaConfigError(
					`${label} is empty: the router keeps serving the supergraph it has. A deploy that replaces it should write the new file in one step (write beside it, then rename).`,
				);
			return { sdl, confirm() {} };
		},
	};
}

function urlSource(
	source: UrlSupergraph,
	timeoutMs: number = URL_TIMEOUT_MS,
): Source {
	const { url, pollMs, headers, allowInsecure, maxBytes } = source;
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
	// Never quoted with its credentials: they are not for a log.
	parsed.username = '';
	parsed.password = '';
	const label = `the supergraph url ${JSON.stringify(parsed.href)}`;
	const everyMs =
		pollMs === undefined
			? DEFAULT_POLL_MS
			: whole(pollMs, 'supergraph.pollMs', 0);
	let etag: string | undefined;
	return {
		label,
		schedule: everyMs === 0 ? undefined : { kind: 'poll', everyMs },
		async read(cancelled) {
			const sent = new Headers(headers);
			if (etag !== undefined) sent.set('if-none-match', etag);
			const unreadable = (cause: unknown) =>
				new GraxiaConfigError(
					`The router could not read ${label}: ${(cause as Error).message} Check that it is reachable from the router.`,
					{ cause },
				);
			let response: Response;
			let sdl: string;
			try {
				response = await fetch(url, {
					headers: sent,
					signal: AbortSignal.any([cancelled, AbortSignal.timeout(timeoutMs)]),
				});
				// A redirect must not lead from https to plain http.
				if (
					!plainHttpAllowed(
						new URL(response.url || url),
						allowInsecure === true,
					)
				)
					throw insecureUrl(label, new URL(response.url).hostname);
				// The timeout and the abort cover the body too.
				sdl =
					response.status === 304 ? '' : await readCapped(response, cap, label);
			} catch (cause) {
				if (cancelled.aborted) throw cancelled.reason;
				if (cause instanceof GraxiaConfigError) throw cause;
				throw unreadable(cause);
			}
			if (response.status === 304) return undefined;
			if (!response.ok)
				throw new GraxiaConfigError(
					`The router could not read ${label}: it answered ${response.status}. Check the url and the headers option; the router keeps serving the supergraph it has.`,
				);
			if (sdl.trim() === '')
				throw new GraxiaConfigError(
					`${label} answered an empty body: the router keeps serving the supergraph it has.`,
				);
			const next = response.headers.get('etag') ?? undefined;
			return {
				sdl,
				confirm() {
					etag = next;
				},
			};
		},
	};
}

/**
 * The source behind the `supergraph` option, or `undefined` for an SDL string
 * and for no option (the router then composes its subgraphs): nothing to read
 * again. Throws a `GraxiaConfigError` for a shape or a value it cannot use.
 */
export function resolveSource(
	supergraph: SupergraphSource | undefined,
	urlTimeoutMs: number = URL_TIMEOUT_MS,
): Source | undefined {
	if (supergraph === undefined || typeof supergraph === 'string')
		return undefined;
	const shape =
		'supergraph must be the SDL as a string, { file } or { url }: exactly one of file and url.';
	if (typeof supergraph !== 'object' || supergraph === null)
		throw new GraxiaConfigError(shape);
	const { file, url } = supergraph as Partial<FileSupergraph & UrlSupergraph>;
	if ((file === undefined) === (url === undefined))
		throw new GraxiaConfigError(shape);
	return file !== undefined
		? fileSource(supergraph as FileSupergraph)
		: urlSource(supergraph as UrlSupergraph, urlTimeoutMs);
}
