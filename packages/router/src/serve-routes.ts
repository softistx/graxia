import { GraxiaConfigError, type GraxiaSocketData } from '@softistx/graxia';

/** The `routes` option of `router.serve`: Bun's `routes`, a record of path to handler, method map, `Response` or static file. */
export type ServeRoutes<R extends string = string> = Bun.Serve.Routes<
	GraxiaSocketData,
	R
>;

/** The path the router serves GraphQL on when `path` is not set: a copy of core's default (AGENTS.md, "Deliberate duplication"). */
const DEFAULT_PATH = '/graphql';

/** The paths the router answers itself: GraphQL (HTTP, SSE and the socket upgrade) and the health probes. */
export function reservedPaths(
	path: string | false | undefined,
	health: { livePath: string; readyPath: string } | undefined,
): string[] {
	return [
		...(path === false ? [] : [path ?? DEFAULT_PATH]),
		...(health ? [health.livePath, health.readyPath] : []),
	];
}

/** The pattern of a Bun route as a regular expression: `:name` is one segment, a final `/*` segment is the rest; any other `*` is a literal. */
function matcherOf(pattern: string): RegExp {
	const parts = pattern.split('/');
	const last = parts.length > 1 && parts[parts.length - 1] === '*';
	const source = (last ? parts.slice(0, -1) : parts)
		.map((part) =>
			part.startsWith(':')
				? '[^/]+'
				: part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
		)
		.join('/');
	return new RegExp(`^${source}${last ? '/.*' : ''}$`);
}

/**
 * Refuses a route that would answer a path of the router. Bun runs a matching
 * route before `fetch`, so a route on `/graphql`, one on a probe, or a
 * wildcard or parameter route that covers one, would take the request away
 * from the router. Throws a `GraxiaConfigError` naming the route.
 */
export function checkRoutes(
	routes: ServeRoutes | undefined,
	reserved: readonly string[],
): void {
	if (routes === undefined) return;
	for (const pattern of Object.keys(routes)) {
		if (!pattern.startsWith('/'))
			throw new GraxiaConfigError(
				`serve.routes: "${pattern}" must be a path that starts with "/", such as "/mcp".`,
			);
		const matcher = matcherOf(pattern);
		const taken = reserved.find((path) => matcher.test(path));
		if (taken !== undefined)
			throw new GraxiaConfigError(
				`serve.routes: "${pattern}" is a path of the router (it covers "${taken}"). Mount the route on another path, such as "/mcp"; the router keeps its GraphQL path (\`path\`) and its health probes (\`health\`).`,
			);
	}
}
