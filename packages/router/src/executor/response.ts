import type { GraphQLFormattedError } from 'graphql';
import { SubgraphError } from '../errors';
import { isRecord } from '../internal';
import { DEFAULT_SUBGRAPH_MAX_RESPONSE_BYTES } from '../options';

/** The GraphQL response of a subgraph, as far as the router reads it. */
export interface SubgraphResult {
	data: Record<string, unknown> | null;
	errors?: readonly GraphQLFormattedError[];
}

/** The statuses a proxy answers for a subgraph that is down. */
const DOWN = new Set([502, 503, 504]);

function isErrorList(value: unknown): value is GraphQLFormattedError[] {
	return (
		Array.isArray(value) &&
		value.every((item) => isRecord(item) && typeof item['message'] === 'string')
	);
}

/**
 * The GraphQL response in a parsed body, or `undefined` when it is not one:
 * `data` is an object or `null`, `errors` a list of objects with a `message`,
 * and without `data` there is at least one error.
 */
export function asResult(body: unknown): SubgraphResult | undefined {
	if (!isRecord(body)) return undefined;
	const { data, errors } = body;
	if (errors !== undefined && !isErrorList(errors)) return undefined;
	if (data === undefined)
		return errors?.length ? { data: null, errors } : undefined;
	if (data !== null && !isRecord(data)) return undefined;
	return errors?.length ? { data, errors } : { data };
}

function tooBig(subgraph: string, status: number, max: number): SubgraphError {
	return new SubgraphError(
		'SUBGRAPH_BAD_RESPONSE',
		subgraph,
		`The ${subgraph} subgraph answered ${status} with a body over maxResponseBytes (${max} bytes).`,
		{ status },
	);
}

/**
 * The body as text, read as a stream: a `Content-Length` over `max` fails at
 * once, and so does a body that grows past it (the reader is cancelled, so
 * the rest is never buffered).
 */
async function readCapped(
	response: Response,
	subgraph: string,
	max: number,
): Promise<string> {
	const { status } = response;
	const declared = Number(response.headers.get('content-length'));
	if (response.headers.has('content-length') && declared > max) {
		await response.body?.cancel().catch(() => {});
		throw tooBig(subgraph, status, max);
	}
	if (!response.body) return '';
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let total = 0;
	let text = '';
	for (;;) {
		const { done, value } = await reader.read();
		if (done) return text + decoder.decode();
		total += value.byteLength;
		if (total > max) {
			await reader.cancel().catch(() => {});
			throw tooBig(subgraph, status, max);
		}
		text += decoder.decode(value, { stream: true });
	}
}

/** Reads the body as a GraphQL response, or throws the {@link SubgraphError} that says why it is not one. */
export async function readResult(
	response: Response,
	subgraph: string,
	maxBytes: number = DEFAULT_SUBGRAPH_MAX_RESPONSE_BYTES,
): Promise<SubgraphResult> {
	const { status } = response;
	// Redirects are not followed: the body of another address is not this subgraph's answer.
	if (status >= 300 && status < 400) {
		// Its body is never read: cancelled, so the connection is not held for it.
		response.body?.cancel().catch(() => {});
		throw new SubgraphError(
			'SUBGRAPH_BAD_RESPONSE',
			subgraph,
			`The ${subgraph} subgraph answered ${status}, a redirect, which the router does not follow.`,
			{ status },
		);
	}
	const text = await readCapped(response, subgraph, maxBytes);
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		body = undefined;
	}
	// A GraphQL body is read whatever the status: a subgraph answers its refusals with a 4xx and `errors`.
	const result = asResult(body);
	if (result) return result;
	if (DOWN.has(status))
		throw new SubgraphError(
			'SUBGRAPH_UNAVAILABLE',
			subgraph,
			`The ${subgraph} subgraph is unavailable: its endpoint answered ${status}.`,
			{ status },
		);
	throw new SubgraphError(
		'SUBGRAPH_BAD_RESPONSE',
		subgraph,
		`The ${subgraph} subgraph answered ${status} with a body that is not a GraphQL response.`,
		{ status },
	);
}
