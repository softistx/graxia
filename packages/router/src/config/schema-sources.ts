import { z } from 'zod';
import { isRecord, MAX_TIMER_MS } from '../internal';
import {
	byShape,
	count,
	flag,
	httpUrl,
	must,
	oneOf,
	shape,
	text,
	whole,
} from './kit';

const TIMEOUT = whole(1, MAX_TIMER_MS, '30000');
const MAX_RESPONSE_BYTES = whole(1, Number.MAX_SAFE_INTEGER, '10485760');

const WATCH = byShape((value) =>
	typeof value === 'boolean'
		? z.boolean()
		: isRecord(value)
			? shape({ debounceMs: count(0, '100').optional() }, '{ debounceMs: 100 }')
			: 'must be true, false or { debounceMs }, such as { debounceMs: 100 }.',
);

const HEADERS = must<Record<string, string>>(
	(value) =>
		isRecord(value) && Object.values(value).every((v) => typeof v === 'string'),
	'an object of header names and string values, such as { authorization: "Bearer …" }',
);

const FILE = shape(
	{
		file: text('"./supergraph.graphql"'),
		watch: WATCH.optional(),
	},
	'{ file: "./supergraph.graphql" }',
);

const URL_SOURCE = shape(
	{
		url: httpUrl('https://registry.internal/supergraph.graphql'),
		pollMs: count(0, '10000').optional(),
		headers: HEADERS.optional(),
		allowInsecure: flag('true').optional(),
		maxBytes: whole(1, Number.MAX_SAFE_INTEGER, '10485760').optional(),
	},
	'{ url: "https://registry.internal/supergraph.graphql" }',
);

/** `supergraph`: the SDL, `{ file }` or `{ url }`. */
export const SUPERGRAPH = byShape((value) => {
	if (typeof value === 'string')
		return value.trim() === ''
			? 'must not be empty: give the SDL, or use { file } or { url }.'
			: z.string();
	if (isRecord(value) && 'file' in value) return FILE;
	if (isRecord(value) && 'url' in value) return URL_SOURCE;
	return 'must be the SDL as a string, { file: "./supergraph.graphql" } or { url: "https://registry.internal/supergraph.graphql" }: exactly one of file and url.';
});

const APP = must<{ fetch: unknown }>(
	(value) => isRecord(value) && typeof value['fetch'] === 'function',
	'an object with a fetch function, such as a graxia instance',
);

const IN_PROCESS = shape(
	{
		app: APP,
		path: text('"/graphql"').optional(),
		timeoutMs: TIMEOUT.optional(),
		maxResponseBytes: MAX_RESPONSE_BYTES.optional(),
		subscriptions: oneOf(['sse']).optional(),
		serverContext: must<object>(
			isRecord,
			'an object, such as { db }',
		).optional(),
	},
	'{ app: users }',
);

const OVER_HTTP = shape(
	{
		url: httpUrl('https://products.internal/graphql'),
		sdl: text('"type Query { … }"').optional(),
		timeoutMs: TIMEOUT.optional(),
		maxResponseBytes: MAX_RESPONSE_BYTES.optional(),
		subscriptions: oneOf(['sse', 'ws']).optional(),
	},
	'{ url: "https://products.internal/graphql" }',
);

/** One entry of `subgraphs`: an app, an app with its settings, or a url. */
const ENTRY = byShape((value) => {
	if (!isRecord(value))
		return 'must be an app (an object with fetch), { app } or { url }, such as { url: "https://products.internal/graphql" }.';
	if (typeof value['fetch'] === 'function') return z.unknown();
	if ('app' in value) return IN_PROCESS;
	if ('url' in value) return OVER_HTTP;
	return 'must be an app with a fetch function, { app } for an app of this process, or { url } for a subgraph over HTTP, such as { url: "https://products.internal/graphql" }.';
});

/** `subgraphs`: the entries by name. */
export const SUBGRAPHS = z.record(text('"products"'), ENTRY, {
	error: (issue) =>
		`must be an object of subgraphs by name, such as { products: { url: "https://products.internal/graphql" } }; got ${typeof issue.input}.`,
});

/** `reload`. */
export const RELOAD = shape(
	{ drainMs: count(0, '30000').optional() },
	'{ drainMs: 30000 }',
);

/** `forwardSubgraphErrors`. */
export const FORWARD = oneOf(['coded', 'verbatim']);

/** `subgraphMaxResponseBytes`. */
export const SUBGRAPH_MAX_RESPONSE_BYTES = MAX_RESPONSE_BYTES;

/** `subgraphTimeoutMs`. */
export const SUBGRAPH_TIMEOUT = TIMEOUT;

/** `health`. */
export const HEALTH = byShape((value) =>
	typeof value === 'boolean'
		? z.boolean()
		: isRecord(value)
			? shape(
					{
						livePath: pathOf('"/healthz"').optional(),
						readyPath: pathOf('"/readyz"').optional(),
						drainDelayMs: whole(0, 60_000, '1000').optional(),
					},
					'{ livePath: "/healthz", readyPath: "/readyz", drainDelayMs: 1000 }',
				)
			: 'must be true, false or { livePath, readyPath }, such as true.',
);

function pathOf(example: string) {
	return must<string>(
		(value) => typeof value === 'string' && /^\/[\w\-./~]*$/.test(value),
		`a path that starts with "/", such as ${example}`,
	);
}
