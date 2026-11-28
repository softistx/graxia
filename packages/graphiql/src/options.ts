import { GraxiaConfigError } from '@softistx/graxia';
import type { Workers } from './assets';

/** How the page runs subscriptions. */
export type Subscriptions = 'ws' | 'sse' | false;

/** Options of {@link graphiql}. */
export interface GraphiQLOptions {
	/**
	 * Serve the page. Default: `process.env.NODE_ENV !== 'production'` (an unset
	 * `NODE_ENV` serves it). `false` leaves the plugin without hooks. A function
	 * `(request) => boolean` decides for each request the explorer would answer;
	 * `false` falls through as a disabled explorer does. `true` in production is
	 * a risk (see the guide).
	 */
	enabled?: boolean | ((request: Request) => boolean);
	/** The page title. Default `"GraphiQL"`. */
	title?: string;
	/** The query the editor starts with. */
	defaultQuery?: string;
	/** The initial content of the headers editor (sent as JSON). */
	headers?: Record<string, string>;
	/** Keep the headers editor's content in local storage. Default `false`. */
	shouldPersistHeaders?: boolean;
	/**
	 * How the page runs subscriptions: `'ws'` (graphql-transport-ws on the same
	 * path), `'sse'` (distinct connections mode) or `false`. Default: detected
	 * from the instance, `'ws'` if its WebSocket is on, else `'sse'` if its SSE
	 * is on, else `false`. An explicit value wins.
	 */
	subscriptions?: Subscriptions;
	/**
	 * Add an Explain tab: the page sends `x-graxia-explain: 1` and shows the
	 * `extensions.queryPlan` of the last response (the subgraph per field, the
	 * fetch order and the durations). Default `false`; `graxia-router dev`
	 * turns it on. The router adds the extension only when its own `explain`
	 * option is on, outside production.
	 */
	explain?: boolean;
	/**
	 * The path of a dev event stream on the same origin, such as
	 * `/__graxia/dev/events`: the page shows composition errors from it as an
	 * overlay. `false` or unset: no stream. `graxia-router dev` sets it.
	 */
	devEvents?: string | false;
}

/** The config the page hands its script, as JSON. */
export interface ClientConfig {
	title: string;
	defaultQuery?: string;
	headers?: Record<string, string>;
	shouldPersistHeaders: boolean;
	subscriptions: Subscriptions;
	/** Present (`true`) only when the Explain tab is on. */
	explain?: true;
	/** Present only when the overlay is on: the stream's path. */
	devEvents?: string;
	/** The asset names of the Monaco workers, from the manifest. */
	workers: Workers;
}

/**
 * The server-context key under which `graxia-router dev` hands the plugin
 * `{ explain, events }`. A copy of the key in the router's `dev/serve.ts`
 * (see AGENTS.md, "Deliberate duplication").
 */
export const DEV_HINT = 'graxia.dev';

/** What `graxia-router dev` says about itself: the plan extension is on, and where its event stream is. */
export interface DevHint {
	readonly explain: boolean;
	readonly events: string | false;
}

/** The hint in a request's server context, or `undefined` when there is none or it is malformed. */
export function devHintOf(
	serverContext: Readonly<Record<string, unknown>>,
): DevHint | undefined {
	const hint = serverContext[DEV_HINT] as Partial<DevHint> | undefined;
	if (typeof hint !== 'object' || hint === null) return undefined;
	return {
		explain: hint.explain === true,
		events:
			typeof hint.events === 'string' && SAME_ORIGIN_PATH.test(hint.events)
				? hint.events
				: false,
	};
}

const SAME_ORIGIN_PATH = /^\/(?!\/)\S*$/;

/** Throws when `devEvents` is not a path on the same origin (`/…`, not `//host` or a URL). */
export function checkDevEvents(value: string | false | undefined): void {
	if (value === undefined || value === false) return;
	if (!SAME_ORIGIN_PATH.test(value))
		throw new GraxiaConfigError(
			`graphiql: devEvents must be a path on the same origin, such as "/__graxia/dev/events"; got ${JSON.stringify(value)}. The page's CSP allows no other origin.`,
		);
}

/** The transport to use when `subscriptions` is not set: the best one the instance has on. */
export function detectSubscriptions(transports: {
	readonly sse: boolean;
	readonly ws: boolean;
}): Subscriptions {
	return transports.ws ? 'ws' : transports.sse ? 'sse' : false;
}

export function clientConfig(
	options: GraphiQLOptions,
	detected: Subscriptions,
	workers: Workers,
	hint?: DevHint,
): ClientConfig {
	const explain = options.explain ?? hint?.explain ?? false;
	const events = options.devEvents ?? hint?.events ?? false;
	return {
		title: options.title ?? 'GraphiQL',
		...(options.defaultQuery !== undefined
			? { defaultQuery: options.defaultQuery }
			: {}),
		...(options.headers ? { headers: options.headers } : {}),
		shouldPersistHeaders: options.shouldPersistHeaders ?? false,
		subscriptions: options.subscriptions ?? detected,
		...(explain ? { explain: true as const } : {}),
		...(events === false ? {} : { devEvents: events }),
		workers,
	};
}
