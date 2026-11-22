import type { GraphQLFormattedError } from 'graphql';
import { SubgraphError } from '../errors';

/** The GraphQL response of a subgraph, as far as the router reads it. */
export interface SubgraphResult {
	data: Record<string, unknown> | null;
	errors?: readonly GraphQLFormattedError[];
}

/** The statuses a proxy answers for a subgraph that is down. */
const DOWN = new Set([502, 503, 504]);

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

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

/** Reads the body as a GraphQL response, or throws the {@link SubgraphError} that says why it is not one. */
export async function readResult(
	response: Response,
	subgraph: string,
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
	const text = await response.text();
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
