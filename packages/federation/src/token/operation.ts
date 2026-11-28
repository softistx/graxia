import { bodyHash } from './encoding';

/**
 * The parts of a GraphQL request a v3 socket token binds to: what the router
 * sends in its `subscribe` message and a subgraph reads in `onParams`.
 */
export interface OperationParams {
	operationName?: string | null | undefined;
	query?: string | null | undefined;
	variables?: Record<string, unknown> | null | undefined;
}

/** JSON with the keys of every object sorted, no whitespace; arrays keep their order. */
function canonicalJson(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
	if (typeof value === 'object' && value !== null) {
		const entries = Object.entries(value)
			.filter(([, entry]) => entry !== undefined)
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
			.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`);
		return `{${entries.join(',')}}`;
	}
	return JSON.stringify(value) ?? 'null';
}

/**
 * The digest a v3 socket token carries and a subgraph compares: the SHA-256,
 * as 43 base64url characters, of the operation name, the query and the
 * variables in a canonical form (keys sorted, no whitespace). An absent or
 * null `operationName` is `null`, an absent `query` is `''` and absent or
 * null `variables` are `{}`; `extensions` and `documentId` are left out.
 *
 * @example
 * // In a custom verifier, after verifySubgraphToken({ ws: true, ... }):
 * if (verdict.ok && verdict.operation !== (await operationDigest(params))) refuse();
 */
export function operationDigest(params: OperationParams): Promise<string> {
	return bodyHash(
		canonicalJson({
			operationName: params.operationName ?? null,
			query: params.query ?? '',
			variables: params.variables ?? {},
		}),
	);
}
