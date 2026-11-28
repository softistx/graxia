import {
	createStateKey,
	GraxiaConfigError,
	getRequestId,
} from '@softistx/graxia';
import { SUBGRAPH_TOKEN_HEADER } from '@softistx/graxia-federation/token';
import { isRecord } from '../internal';
import type { RouterPlugin } from '../plugins/types';

/** The headers the router forwards for one subgraph. */
export interface PropagateSubgraph {
	/** Request headers of the client forwarded to this subgraph, beside `propagate.headers`. */
	headers?: readonly string[];
	/** Response headers of this subgraph sent back to the client, beside `propagate.responseHeaders`. */
	responseHeaders?: readonly string[];
}

/** The `propagate` option: the headers that cross the router, by name. */
export interface PropagateOptions {
	/** Request headers of the client forwarded to every subgraph. None by default. */
	headers?: readonly string[];
	/**
	 * Response headers of the subgraphs sent back to the client. None by
	 * default: `set-cookie` too crosses only when it is named.
	 */
	responseHeaders?: readonly string[];
	/** More headers for one subgraph, keyed by its name as composed. */
	perSubgraph?: Readonly<Record<string, PropagateSubgraph>>;
}

/** The checked allow-lists, in lower case. */
export interface Propagation {
	/** The subgraphs `perSubgraph` names. */
	readonly named: readonly string[];
	/** The client headers forwarded to `subgraph`. */
	request(subgraph: string): readonly string[];
	/** The headers of `subgraph` sent back to the client. */
	response(subgraph: string): readonly string[];
}

const REQUEST_ID = 'x-request-id';

const HOP_BY_HOP =
	'it is a hop-by-hop header, which belongs to one connection.';
const OWN_CALL = 'the router sets it itself on each call.';
const OWN_RESPONSE = 'the router sets it itself on its response.';

/** The hop-by-hop header names: they belong to one connection and never cross the router. */
export const HOP_BY_HOP_HEADERS: readonly string[] = [
	'connection',
	'keep-alive',
	'proxy-authenticate',
	'proxy-authorization',
	'proxy-connection',
	'te',
	'trailer',
	'transfer-encoding',
	'upgrade',
];

const HOPS = HOP_BY_HOP_HEADERS.map((name) => [name, HOP_BY_HOP] as const);

/** The request headers no allow-list can name, with why. */
const NEVER_FORWARDED = new Map<string, string>([
	...HOPS,
	['host', OWN_CALL],
	['content-length', OWN_CALL],
	['content-type', OWN_CALL],
	['content-encoding', OWN_CALL],
	['accept', OWN_CALL],
	['expect', HOP_BY_HOP],
	[REQUEST_ID, 'the router sends its own request id to the subgraphs.'],
	[
		SUBGRAPH_TOKEN_HEADER,
		'the router signs its calls itself (the keys option).',
	],
]);

/** The response headers no allow-list can name, with why. */
const NEVER_RETURNED = new Map<string, string>([
	...HOPS,
	['content-length', OWN_RESPONSE],
	['content-type', OWN_RESPONSE],
	['content-encoding', OWN_RESPONSE],
	[REQUEST_ID, 'the router answers with its own request id.'],
]);

/** An HTTP header name: a token of RFC 9110. */
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

const SHAPE =
	'The propagate option of createRouter must be { headers?, responseHeaders?, perSubgraph? }, each list an array of header names.';

/** One allow-list, checked: lower case, no duplicate. */
function listOf(
	value: unknown,
	where: string,
	refused: ReadonlyMap<string, string>,
	verb: string,
): string[] {
	if (value === undefined) return [];
	if (!Array.isArray(value))
		throw new GraxiaConfigError(
			`${where} must be an array of header names, such as ['authorization'].`,
		);
	const names = new Set<string>();
	for (const entry of value) {
		if (typeof entry !== 'string' || !HEADER_NAME.test(entry))
			throw new GraxiaConfigError(
				`${where} holds ${JSON.stringify(entry)}, which is not a header name.`,
			);
		const name = entry.toLowerCase();
		const why = refused.get(name);
		if (why)
			throw new GraxiaConfigError(`${where} cannot ${verb} "${name}": ${why}`);
		names.add(name);
	}
	return [...names];
}

/**
 * Checks the `propagate` option. Throws a `GraxiaConfigError` for a value
 * that is not the option's shape, a name that is not a header name, and a
 * header that never crosses the router.
 */
export function resolvePropagate(option: unknown): Propagation {
	if (option !== undefined && !isRecord(option))
		throw new GraxiaConfigError(SHAPE);
	const { headers, responseHeaders, perSubgraph } = option ?? {};
	if (perSubgraph !== undefined && !isRecord(perSubgraph))
		throw new GraxiaConfigError(SHAPE);
	const forward = (value: unknown, where: string) =>
		listOf(value, where, NEVER_FORWARDED, 'forward');
	const back = (value: unknown, where: string) =>
		listOf(value, where, NEVER_RETURNED, 'send back');
	const all = {
		request: forward(headers, 'propagate.headers'),
		response: back(responseHeaders, 'propagate.responseHeaders'),
	};
	const per = new Map<string, typeof all>();
	for (const [name, entry] of Object.entries(perSubgraph ?? {})) {
		if (!isRecord(entry)) throw new GraxiaConfigError(SHAPE);
		const at = `propagate.perSubgraph.${name}`;
		per.set(name, {
			request: [
				...new Set([
					...all.request,
					...forward(entry['headers'], `${at}.headers`),
				]),
			],
			response: [
				...new Set([
					...all.response,
					...back(entry['responseHeaders'], `${at}.responseHeaders`),
				]),
			],
		});
	}
	return {
		named: [...per.keys()],
		request: (subgraph) => (per.get(subgraph) ?? all).request,
		response: (subgraph) => (per.get(subgraph) ?? all).response,
	};
}

/** Refuses a `perSubgraph` name the supergraph does not have. */
export function assertPropagateSubgraphs(
	{ named }: Propagation,
	subgraphs: readonly string[],
): void {
	for (const name of named)
		if (!subgraphs.includes(name))
			throw new GraxiaConfigError(
				`propagate.perSubgraph names ${JSON.stringify(name)}, which the supergraph does not have. Its subgraphs are: ${subgraphs.join(', ')}.`,
			);
}

/** The headers of the client's request, kept for the calls of its operation. */
const CLIENT_HEADERS = createStateKey<Headers>('router.client-headers');

/** The headers the client's `connection` header names: hop-by-hop for that request. */
function connectionNames(client: Headers): ReadonlySet<string> {
	const value = client.get('connection');
	if (!value) return new Set();
	return new Set(value.split(',').map((name) => name.trim().toLowerCase()));
}

/**
 * The router's first built-in around a subgraph call. Each call carries the
 * router's own request id and the client headers its allow-list names,
 * nothing else of the client's request; the response headers its allow-list
 * names go back to the client, `set-cookie` one cookie at a time and any
 * other header appended to what another subgraph gave.
 */
export function propagation(lists: Propagation): RouterPlugin {
	return {
		name: 'router:propagate',
		onContext({ request, state }) {
			// A snapshot: a later edit of the request's headers is not the client's.
			state.set(CLIENT_HEADERS, new Headers(request.headers));
		},
		onSubgraphRequest({ subgraph, headers, state }) {
			const id = getRequestId(state);
			if (id) headers.set(REQUEST_ID, id);
			const names = lists.request(subgraph);
			const client = names.length > 0 && state.get(CLIENT_HEADERS);
			if (!client) return;
			const hops = connectionNames(client);
			for (const name of names) {
				const value = hops.has(name) ? null : client.get(name);
				if (value !== null) headers.set(name, value);
			}
		},
		onSubgraphResponse({ subgraph, headers, state }) {
			const hops = connectionNames(headers);
			for (const name of lists.response(subgraph)) {
				if (hops.has(name)) continue;
				const values =
					name === 'set-cookie'
						? headers.getSetCookie()
						: [headers.get(name)].filter((value) => value !== null);
				for (const value of values) state.responseHeaders.append(name, value);
			}
		},
	};
}
