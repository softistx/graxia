import type { ForwardOptions } from '../forward';
import { DEFAULT_SUBGRAPH_MAX_RESPONSE_BYTES } from '../options';
import { readCapped } from '../read-capped';
import type { SubgraphTarget, Transport } from './call';
import { createExecutor, type SubgraphExecutor } from './executor';
import { bodyTooBig } from './response';

/** The origin of the requests an in-process subgraph receives: no socket is behind it. */
export const IN_PROCESS_ORIGIN = 'http://graxia.local';

/** The path an in-process subgraph is called on when its entry gives none: core's default. */
export const DEFAULT_IN_PROCESS_PATH = '/graphql';

/** The `fetch` of an app, as the router calls it: with the host context its entry gives. */
export type AppFetch = (
	request: Request,
	serverContext?: object,
) => Response | Promise<Response>;

/** An app of this process the router calls as a subgraph. */
export interface InProcessTarget {
	/** The app's `fetch`, bound to it. */
	readonly fetch: AppFetch;
	/** The path of its GraphQL endpoint. */
	readonly path: string;
	/** The host context each call hands it. */
	readonly serverContext: object | undefined;
}

/** The url of the requests `target` receives. */
export function inProcessUrl(path: string): string {
	return `${IN_PROCESS_ORIGIN}${path}`;
}

/**
 * The transport both in-process transports share: each call is a `Request`
 * handed to the app's `fetch`, cut by the call's signal (the call rejects when
 * it aborts, while the app answers and while `read` reads the response). A
 * call whose signal is already aborted never reaches the app.
 */
function inProcessCall(
	target: InProcessTarget,
	read: (response: Response, aborted: Promise<never>) => Promise<Response>,
): Transport {
	return async (url, { signal, ...init }) => {
		signal.throwIfAborted();
		const { promise: aborted, reject } = Promise.withResolvers<never>();
		const abort = () => reject(signal.reason);
		signal.addEventListener('abort', abort, { once: true });
		try {
			const response = await Promise.race([
				Promise.resolve().then(() =>
					target.fetch(
						new Request(url, { ...init, signal }),
						target.serverContext,
					),
				),
				aborted,
			]);
			return await read(response, aborted);
		} finally {
			signal.removeEventListener('abort', abort);
		}
	};
}

/**
 * The transport of an in-process subgraph: each call is a `Request` handed to
 * the app's `fetch`, so the app's whole pipeline runs (plugins, limits,
 * masking) and no socket opens. An app that does not watch the request's
 * signal is still cut by it: the call rejects when the signal aborts, while
 * the app answers and while its body is read. A call whose signal is already
 * aborted never reaches the app.
 */
export function inProcessTransport(
	target: InProcessTarget,
	limit: { readonly subgraph: string; readonly maxBytes: number },
): Transport {
	return inProcessCall(target, async (response, aborted) => {
		if (!response.body) return response;
		const { status, statusText, headers } = response;
		// Read here, under the signal: a body that never ends is cut too.
		const text = await readCapped(
			response,
			limit.maxBytes,
			() => bodyTooBig(limit.subgraph, status, limit.maxBytes),
			aborted,
		);
		return new Response(text, { status, statusText, headers });
	});
}

/**
 * The transport of a subscription to an in-process subgraph: as
 * {@link inProcessTransport}, but the body is not read, so server-sent events
 * stream. The caller reads the body under the same signal.
 */
export function inProcessStreamTransport(target: InProcessTarget): Transport {
	return inProcessCall(target, async (response) => response);
}

/** What {@link createInProcessExecutor} needs to know about a subgraph. */
export interface InProcessExecutorOptions
	extends ForwardOptions,
		Pick<SubgraphTarget, 'timeoutMs' | 'maxResponseBytes'> {
	readonly app: InProcessTarget;
}

/**
 * The executor of one subgraph that lives in this process: a JSON `POST` per
 * request of the stitched schema, handed to the app's `fetch`. No client
 * header is forwarded.
 */
export function createInProcessExecutor({
	app,
	...options
}: InProcessExecutorOptions): SubgraphExecutor {
	return createExecutor({
		...options,
		where: 'in process',
		url: inProcessUrl(app.path),
		transport: inProcessTransport(app, {
			subgraph: options.subgraph,
			maxBytes: options.maxResponseBytes ?? DEFAULT_SUBGRAPH_MAX_RESPONSE_BYTES,
		}),
		via: { kind: 'sse', transport: inProcessStreamTransport(app) },
	});
}
