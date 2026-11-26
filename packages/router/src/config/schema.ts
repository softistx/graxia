import { GraxiaConfigError } from '@softistx/graxia';
import type { z } from 'zod';
import { formatIssues } from './issues';
import { flag, shape, text, whole } from './kit';
import { CORE_KEYS } from './schema-core';
import { checkDev, DEV } from './schema-dev';
import { KEYS, PLAN_CACHE, PROPAGATE, SIGNING } from './schema-security';
import {
	FORWARD,
	HEALTH,
	RELOAD,
	SUBGRAPH_MAX_RESPONSE_BYTES,
	SUBGRAPH_TIMEOUT,
	SUBGRAPHS,
	SUPERGRAPH,
} from './schema-sources';

/** `server`: where the CLI listens; the router's own options do not say. */
const SERVER = shape(
	{
		port: whole(0, 65_535, '4000').optional(),
		hostname: text('"0.0.0.0"').optional(),
	},
	'{ port: 4000, hostname: "0.0.0.0" }',
);

const ROUTER_KEYS = {
	supergraph: SUPERGRAPH.optional(),
	subgraphs: SUBGRAPHS.optional(),
	reload: RELOAD.optional(),
	keys: KEYS.optional(),
	signing: SIGNING.optional(),
	propagate: PROPAGATE.optional(),
	planCache: PLAN_CACHE.optional(),
	explain: flag('true').optional(),
	subgraphTimeoutMs: SUBGRAPH_TIMEOUT.optional(),
	subgraphMaxResponseBytes: SUBGRAPH_MAX_RESPONSE_BYTES.optional(),
	forwardSubgraphErrors: FORWARD.optional(),
	health: HEALTH.optional(),
	server: SERVER.optional(),
	dev: DEV.optional(),
};

const NO_SOURCE =
	'needs a supergraph (the SDL, { file } or { url }) or subgraphs (the subgraphs to compose at start), such as { subgraphs: { products: { url: "https://products.internal/graphql" } } }.';

/** The whole config: the router's options, core's, and `server`. */
export const CONFIG_SCHEMA = shape(
	{ ...ROUTER_KEYS, ...CORE_KEYS },
	'{ subgraphs: { products: { url: "https://products.internal/graphql" } } }',
).superRefine((config, ctx) => {
	if (config.supergraph === undefined && config.subgraphs === undefined)
		ctx.addIssue({ code: 'custom', message: NO_SOURCE });
	checkDev(config as Parameters<typeof checkDev>[0], ctx);
	if (config.signing !== undefined && config.keys === undefined)
		ctx.addIssue({
			code: 'custom',
			path: ['signing'],
			message:
				'needs keys: the router signs its calls only with a key, such as keys: { kid: "2026-11", secret: process.env.SUBGRAPH_SECRET }.',
		});
});

/** Why a config is refused: one `router config: <path> <problem>` line per issue. */
export function configError(error: z.ZodError): GraxiaConfigError {
	const lines = formatIssues(error.issues).map(
		(line) => `router config: ${line}`,
	);
	return new GraxiaConfigError(lines.join('\n'), { cause: error });
}

/**
 * Checks a router config against its schema and returns it unchanged.
 * Throws a `GraxiaConfigError` that names every refused key by its path and
 * says how to fix it.
 */
export function parseRouterConfig<T>(config: T): T {
	const result = CONFIG_SCHEMA.safeParse(config);
	if (!result.success) throw configError(result.error);
	return config;
}
