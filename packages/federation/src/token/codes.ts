/** The error codes of `@softistx/graxia-federation`, all three emitted by `subgraphAuth` with a 401. */
export const FEDERATION_ERROR_CODES = [
	'SUBGRAPH_TOKEN_REQUIRED',
	'SUBGRAPH_TOKEN_INVALID',
	'SUBGRAPH_TOKEN_EXPIRED',
] as const;

/** A code only `@softistx/graxia-federation` emits. */
export type FederationErrorCode = (typeof FEDERATION_ERROR_CODES)[number];

/** The two codes a token that was sent can be refused with. */
export type SubgraphTokenRefusalCode = Exclude<
	FederationErrorCode,
	'SUBGRAPH_TOKEN_REQUIRED'
>;

declare module '@softistx/graxia' {
	interface GraxiaErrorCodes {
		/** Emitted by @softistx/graxia-federation: a 401, the request carries no router token and `subgraphAuth` protects what it asks for. */
		SUBGRAPH_TOKEN_REQUIRED: true;
		/** Emitted by @softistx/graxia-federation: a 401, the router token is malformed, names an unknown key, does not match the body or the subgraph, or was already used. */
		SUBGRAPH_TOKEN_INVALID: true;
		/** Emitted by @softistx/graxia-federation: a 401, the router token is authentic but past its expiry and the clock skew. */
		SUBGRAPH_TOKEN_EXPIRED: true;
	}
}
