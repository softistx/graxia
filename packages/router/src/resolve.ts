import { GraxiaConfigError } from '@softistx/graxia';
import type { Transport } from './executor/call';
import { httpTransport } from './executor/http';
import {
	type InProcessTarget,
	inProcessTransport,
	inProcessUrl,
} from './executor/in-process';
import {
	SUBSCRIPTION_TRANSPORTS,
	type SubscriptionTransport,
} from './executor/upstream';
import {
	DEFAULT_SUBGRAPH_MAX_RESPONSE_BYTES,
	DEFAULT_SUBGRAPH_TIMEOUT_MS,
	MAX_SUBGRAPH_TIMEOUT_MS,
} from './options';
import { readSubgraphs, type SubgraphEntry } from './subgraphs';

/** A subgraph the router calls. */
export interface RouterSubgraph {
	/** Its name, as composed. */
	readonly name: string;
	/** The endpoint the router calls: the supergraph's, the entry's, or `http://graxia.local/…` in process. */
	readonly url: string;
	/** The timeout of one call, in milliseconds. */
	readonly timeoutMs: number;
	/** The most bytes of one response body the router reads. */
	readonly maxResponseBytes: number;
	/** How a subscription reaches it. */
	readonly subscriptions: SubscriptionTransport;
	/** The app that serves it, when it lives in this process. */
	readonly app?: InProcessTarget;
}

const NOT_HTTP = 'the router calls subgraphs over http or https';

/** Why the router cannot call `url`, or `undefined` when it can. The url is quoted in the message, without its credentials. */
function urlProblem(url: string): string | undefined {
	if (!URL.canParse(url)) return `(${JSON.stringify(url)}): ${NOT_HTTP}`;
	const parsed = new URL(url);
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
		return `(${JSON.stringify(url)}): ${NOT_HTTP}`;
	if (parsed.username === '' && parsed.password === '') return undefined;
	parsed.username = '';
	parsed.password = '';
	return `(${JSON.stringify(parsed.href)}, credentials removed): a url must not carry a user name or a password`;
}

/** A refused value, as a message shows it: a string in quotes (`"30"` is not `30`), a number as it is written. */
export function shown(value: unknown): string {
	if (typeof value === 'number' || typeof value === 'bigint')
		return String(value);
	if (typeof value === 'string')
		return JSON.stringify(value.replace(/(\/\/)[^/\s@]*@/g, '$1<redacted>@'));
	try {
		return JSON.stringify(value) ?? String(value);
	} catch {
		return String(value);
	}
}

function timeoutOf(value: number | undefined, option: string): number {
	if (value === undefined) return DEFAULT_SUBGRAPH_TIMEOUT_MS;
	if (!Number.isInteger(value) || value < 1 || value > MAX_SUBGRAPH_TIMEOUT_MS)
		throw new GraxiaConfigError(
			`${option} must be a whole number of milliseconds from 1 to ${MAX_SUBGRAPH_TIMEOUT_MS}; got ${shown(value)}.`,
		);
	return value;
}

function maxResponseBytesOf(value: number | undefined, option: string): number {
	if (value === undefined) return DEFAULT_SUBGRAPH_MAX_RESPONSE_BYTES;
	if (!Number.isSafeInteger(value) || value < 1)
		throw new GraxiaConfigError(
			`${option} must be a whole number of bytes, at least 1; got ${shown(value)}.`,
		);
	return value;
}

/** The subscription transport an entry asks for: `sse` by default, and only `sse` for an app of this process, which has no socket. */
function subscriptionsOf(
	value: unknown,
	name: string,
	inProcess: boolean,
): SubscriptionTransport {
	if (value === undefined) return 'sse';
	if (!SUBSCRIPTION_TRANSPORTS.includes(value as SubscriptionTransport))
		throw new GraxiaConfigError(
			`subgraphs.${name}.subscriptions must be 'sse' or 'ws'; got ${shown(value)}.`,
		);
	if (inProcess && value === 'ws')
		throw new GraxiaConfigError(
			`subgraphs.${name}.subscriptions is 'ws', but ${name} is an app of this process: it has no socket. Keep 'sse' (served through its fetch), or give the subgraph a url.`,
		);
	return value as SubscriptionTransport;
}

/** What {@link resolveSubgraphs} reads of the router's options. */
export interface SubgraphOptions {
	readonly subgraphs?: Readonly<Record<string, SubgraphEntry>> | undefined;
	readonly subgraphTimeoutMs?: number | undefined;
	readonly subgraphMaxResponseBytes?: number | undefined;
}

/**
 * Applies the `subgraphs` option to the subgraphs a supergraph names (or to
 * the ones about to be composed), refusing what cannot be called.
 */
export function resolveSubgraphs(
	composed: Iterable<{ name: string; url: string }>,
	options: SubgraphOptions,
): Map<string, RouterSubgraph> {
	const sources = readSubgraphs(options.subgraphs);
	const fallback = timeoutOf(options.subgraphTimeoutMs, 'subgraphTimeoutMs');
	const fallbackBytes = maxResponseBytesOf(
		options.subgraphMaxResponseBytes,
		'subgraphMaxResponseBytes',
	);
	const resolved = new Map<string, RouterSubgraph>();
	for (const { name, url: composedUrl } of composed) {
		const source = sources.get(name);
		const timeoutMs =
			source?.timeoutMs === undefined
				? fallback
				: timeoutOf(source.timeoutMs, `subgraphs.${name}.timeoutMs`);
		const maxResponseBytes =
			source?.maxResponseBytes === undefined
				? fallbackBytes
				: maxResponseBytesOf(
						source.maxResponseBytes,
						`subgraphs.${name}.maxResponseBytes`,
					);
		if (source?.app) {
			const url = inProcessUrl(source.app.path);
			const subscriptions = subscriptionsOf(source.subscriptions, name, true);
			resolved.set(name, {
				name,
				url,
				timeoutMs,
				maxResponseBytes,
				subscriptions,
				app: source.app,
			});
			continue;
		}
		const url = source?.url ?? composedUrl;
		const problem = urlProblem(url);
		if (problem)
			throw new GraxiaConfigError(
				`The ${name} subgraph has no usable url ${problem}. Give it one at composition, or in createRouter: subgraphs: { ${JSON.stringify(name)}: { url } }.`,
			);
		resolved.set(name, {
			name,
			url,
			timeoutMs,
			maxResponseBytes,
			subscriptions: subscriptionsOf(source?.subscriptions, name, false),
		});
	}
	for (const name of sources.keys()) {
		if (resolved.has(name)) continue;
		throw new GraxiaConfigError(
			`The subgraphs option names ${JSON.stringify(name)}, which the supergraph does not have. Its subgraphs are: ${[...resolved.keys()].join(', ')}.`,
		);
	}
	return resolved;
}

/** How the router reaches `subgraph`, and where that is for a message. */
export function reach(subgraph: RouterSubgraph): {
	where: string;
	url: string;
	transport: Transport;
} {
	const { url } = subgraph;
	return subgraph.app
		? {
				where: 'in process',
				url,
				transport: inProcessTransport(subgraph.app, {
					subgraph: subgraph.name,
					maxBytes: subgraph.maxResponseBytes,
				}),
			}
		: { where: `at ${url}`, url, transport: httpTransport };
}
