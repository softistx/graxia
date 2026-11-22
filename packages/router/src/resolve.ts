import { GraxiaConfigError } from '@softistx/graxia';
import type { Transport } from './executor/call';
import { httpTransport } from './executor/http';
import {
	type InProcessTarget,
	inProcessTransport,
	inProcessUrl,
} from './executor/in-process';
import {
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

/** What {@link resolveSubgraphs} reads of the router's options. */
export interface SubgraphOptions {
	readonly subgraphs?: Readonly<Record<string, SubgraphEntry>> | undefined;
	readonly subgraphTimeoutMs?: number | undefined;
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
	const resolved = new Map<string, RouterSubgraph>();
	for (const { name, url: composedUrl } of composed) {
		const source = sources.get(name);
		const timeoutMs =
			source?.timeoutMs === undefined
				? fallback
				: timeoutOf(source.timeoutMs, `subgraphs.${name}.timeoutMs`);
		if (source?.app) {
			const url = inProcessUrl(source.app.path);
			resolved.set(name, { name, url, timeoutMs, app: source.app });
			continue;
		}
		const url = source?.url ?? composedUrl;
		const problem = urlProblem(url);
		if (problem)
			throw new GraxiaConfigError(
				`The ${name} subgraph has no usable url ${problem}. Give it one at composition, or in createRouter: subgraphs: { ${JSON.stringify(name)}: { url } }.`,
			);
		resolved.set(name, { name, url, timeoutMs });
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
		? { where: 'in process', url, transport: inProcessTransport(subgraph.app) }
		: { where: `at ${url}`, url, transport: httpTransport };
}
