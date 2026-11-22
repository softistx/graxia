/**
 * The headers for a request to registry.npmjs.org. The packages are
 * restricted, so an anonymous query answers 404 (as for a version never
 * published); `NPM_SOFTISTX_READ_TOKEN` (else `NPM_TOKEN`), when set, is sent as a bearer
 * token; it is never logged. Without it the
 * headers carry no authorization.
 */
export function npmHeaders(
	extra: Record<string, string> = {},
	env: Record<string, string | undefined> = process.env,
): Record<string, string> {
	const token = env.NPM_SOFTISTX_READ_TOKEN || env.NPM_TOKEN;
	return token ? { ...extra, authorization: `Bearer ${token}` } : { ...extra };
}
