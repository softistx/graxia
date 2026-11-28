import { SUBGRAPH_TOKEN_HEADER } from '@softistx/graxia-federation/token';

/**
 * The headers of a socket's upgrade: the call's own, without what only a JSON
 * `POST` needs (and without the token, which travels in `connection_init`).
 * The router signs a socket over these, since they are what the subgraph sees.
 */
export function upgradeHeaders(headers: Headers): Headers {
	const upgrade = new Headers(headers);
	for (const name of ['content-type', 'accept', SUBGRAPH_TOKEN_HEADER])
		upgrade.delete(name);
	return upgrade;
}
