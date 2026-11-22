/** A signing key as `subgraphAuth` and the router's `keys` take it. */
export interface SigningKey {
	readonly kid: string;
	readonly secret: string;
}

/**
 * The key of the examples and their specs: public, so never a real one. A
 * deployment reads its own from the environment (`openssl rand -base64 48`);
 * `keyFromEnv` refuses to fall back to this one in production.
 */
export const EXAMPLE_KEY: SigningKey = {
	kid: 'example',
	secret: 'example-only-secret-of-at-least-32-bytes',
};

/** The key a process runs with: `SUBGRAPH_SECRET`, or the example key outside production. */
export function keyFromEnv(env = process.env): SigningKey {
	const secret = env['SUBGRAPH_SECRET'];
	if (secret) return { kid: env['SUBGRAPH_KID'] ?? 'env', secret };
	if (env['NODE_ENV'] === 'production')
		throw new Error(
			'Set SUBGRAPH_SECRET (32 bytes or more, e.g. `openssl rand -base64 48`).',
		);
	return EXAMPLE_KEY;
}
