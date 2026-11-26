import {
	GraxiaConfigError,
	type ServerContextArg,
	type WithServerContext,
} from '@softistx/graxia';
import {
	type AppFetch,
	DEFAULT_IN_PROCESS_PATH,
	type InProcessTarget,
} from './executor/in-process';
import type { SubgraphOverride } from './options';

/**
 * An app the router calls in this process: a graxia instance, or anything
 * with its `fetch` (a Web `Request` in, a `Response` out). `HostCtx` is the
 * host context the app's `fetch` takes as its second argument.
 */
export interface SubgraphApp<HostCtx extends object = Record<never, never>> {
	fetch(
		request: Request,
		...serverContext: ServerContextArg<HostCtx>
	): Response | Promise<Response>;
}

/**
 * A subgraph that lives in the router's process: the router calls
 * `app.fetch` instead of opening a socket. `serverContext` is what each call
 * hands the app as its host context; it is required when the app's `HostCtx`
 * has required keys.
 */
export type InProcessSubgraph<HostCtx extends object = Record<never, never>> = {
	/** The app that serves the subgraph. */
	app: SubgraphApp<HostCtx>;
	/** The path of its GraphQL endpoint; `/graphql` by default, as core's `path`. */
	path?: string;
	/** The timeout of one call to this subgraph, in milliseconds; `subgraphTimeoutMs` by default. */
	timeoutMs?: number;
	/** The most bytes of one response of this subgraph the router reads; 10 MiB by default. */
	maxResponseBytes?: number;
	/** Its subscriptions go over server-sent events, through the app's `fetch`; a socket needs a url. */
	subscriptions?: 'sse';
} & WithServerContext<HostCtx>;

/** A subgraph the router calls over HTTP. */
export interface UrlSubgraph extends SubgraphOverride {
	/**
	 * Its SDL, read only when the router composes the supergraph itself.
	 * Without it the router asks the subgraph: `{ _service { sdl } }`.
	 */
	sdl?: string;
}

/**
 * An app of any host context, as the `subgraphs` option holds it: `any`,
 * since `createRouter` checks the host context of each entry with {@link CheckSubgraphs}.
 */
interface AnyApp {
	fetch: (request: Request, serverContext: any) => Response | Promise<Response>;
}

/** One entry of the `subgraphs` option: an app, an app with its settings, or a url. */
export type SubgraphEntry =
	| AnyApp
	| {
			app: AnyApp;
			path?: string;
			timeoutMs?: number;
			maxResponseBytes?: number;
			subscriptions?: 'sse';
			serverContext?: object;
	  }
	| UrlSubgraph;

/** The arguments an app's `fetch` takes after the request. */
type HostArgs<App> = App extends {
	fetch: (request: Request, ...rest: infer Rest) => unknown;
}
	? Rest
	: [];

/** What one entry has to be, given the host context its app asks for. */
type CheckSubgraph<Entry> = Entry extends { fetch: unknown }
	? [] extends HostArgs<Entry>
		? unknown
		: // An app that needs a host context cannot be passed bare.
			{ app: Entry; serverContext: HostArgs<Entry>[0] }
	: Entry extends { app: infer App }
		? [] extends HostArgs<App>
			? { serverContext?: HostArgs<App>[0] }
			: { serverContext: HostArgs<App>[0] }
		: unknown;

/**
 * The check `createRouter` runs on its `subgraphs` option: an app whose
 * `HostCtx` has required keys must come as `{ app, serverContext }`, with a
 * `serverContext` of that type.
 */
export type CheckSubgraphs<Subgraphs> = {
	[Name in keyof Subgraphs]: CheckSubgraph<Subgraphs[Name]>;
};

/** One entry of the `subgraphs` option, once read. */
export type SubgraphSource =
	| {
			readonly app: InProcessTarget;
			readonly url?: undefined;
			readonly sdl?: undefined;
			readonly timeoutMs: number | undefined;
			readonly maxResponseBytes: number | undefined;
			readonly subscriptions: unknown;
	  }
	| {
			readonly app?: undefined;
			readonly url: string | undefined;
			readonly sdl: string | undefined;
			readonly timeoutMs: number | undefined;
			readonly maxResponseBytes: number | undefined;
			readonly subscriptions: unknown;
	  };

const hasFetch = (value: object): value is { fetch: AppFetch } =>
	typeof (value as { fetch?: unknown }).fetch === 'function';

function targetOf(
	name: string,
	app: { fetch: AppFetch },
	path: unknown = DEFAULT_IN_PROCESS_PATH,
	serverContext?: object,
): InProcessTarget {
	if (typeof path !== 'string' || !path.startsWith('/'))
		throw new GraxiaConfigError(
			`subgraphs.${name}.path must start with "/", like the path option of the app; got ${JSON.stringify(path)}.`,
		);
	return { fetch: (...args) => app.fetch(...args), path, serverContext };
}

function readEntry(name: string, entry: unknown): SubgraphSource {
	if (typeof entry === 'object' && entry !== null) {
		if (hasFetch(entry))
			return {
				app: targetOf(name, entry),
				timeoutMs: undefined,
				maxResponseBytes: undefined,
				subscriptions: undefined,
			};
		const {
			app,
			path,
			serverContext,
			url,
			sdl,
			timeoutMs,
			maxResponseBytes,
			subscriptions,
		} = entry as Record<string, unknown>;
		if (app === undefined)
			return {
				url: url as string | undefined,
				sdl: sdl as string | undefined,
				timeoutMs: timeoutMs as number | undefined,
				maxResponseBytes: maxResponseBytes as number | undefined,
				subscriptions,
			};
		if (typeof app === 'object' && app !== null && hasFetch(app)) {
			// An app is called in process: a url or an sdl beside it would be silently ignored.
			const extra = url !== undefined ? 'url' : sdl !== undefined ? 'sdl' : '';
			if (extra)
				throw new GraxiaConfigError(
					`subgraphs.${name} has both app and ${extra}: an app is called in this process and gives its own SDL. Keep app, or keep url (with sdl) to call the subgraph over HTTP.`,
				);
			return {
				app: targetOf(name, app, path, serverContext as object | undefined),
				timeoutMs: timeoutMs as number | undefined,
				maxResponseBytes: maxResponseBytes as number | undefined,
				subscriptions,
			};
		}
	}
	throw new GraxiaConfigError(
		`subgraphs.${name} must be an app (an object with a fetch function), { app } or { url }.`,
	);
}

/** Reads the `subgraphs` option: each entry as an in-process app or a url, by name. */
export function readSubgraphs(
	subgraphs: Readonly<Record<string, SubgraphEntry>> | undefined,
): Map<string, SubgraphSource> {
	const sources = new Map<string, SubgraphSource>();
	for (const [name, entry] of Object.entries(subgraphs ?? {}))
		sources.set(name, readEntry(name, entry));
	return sources;
}
