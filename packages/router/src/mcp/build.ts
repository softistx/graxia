import { GraxiaConfigError } from '@softistx/graxia';
import {
	createMcp,
	type Mcp,
	type McpHost,
	type McpOptions,
} from '@softistx/graxia-mcp';
import type { Router } from '../router-types';
import { ACTIVE_GENERATION, type Active } from '../supergraph/active';
import type { RouterMcpOptions } from './options';
import { withTagNeeds } from './tags';

/**
 * The generation the router serves now, as the router counts it for its drain.
 * `undefined` before the first supergraph is served.
 */
export function activeOf<HostCtx extends object>(
	router: Router<HostCtx>,
): Active<HostCtx> | undefined {
	if (!(ACTIVE_GENERATION in router))
		throw new GraxiaConfigError(
			'routerMcp needs a router made by createRouter: this object does not expose the generation it serves.',
		);
	return (router as { [ACTIVE_GENERATION]?: Active<HostCtx> })[
		ACTIVE_GENERATION
	];
}

/**
 * The MCP server of one generation: `createMcp` over a host whose schema is
 * the generation's public schema (with its tags read as permissions when
 * `tags` is set) and whose `execute` is that generation's own, counted in its
 * drain: a call runs on the supergraph its tools were built for, through its
 * plan, subgraphs, plugins and context, and a reload waits for it. Throws
 * what `createMcp` throws: a persisted operation the schema does not accept
 * is a `GraxiaConfigError`.
 */
export function buildMcp<HostCtx extends object>(
	active: Active<HostCtx>,
	options: RouterMcpOptions<HostCtx>,
): Mcp<HostCtx> {
	const { tags, drainMs: _drainMs, operations, ...rest } = options;
	const { info } = active.generation;
	const mcpOptions: McpOptions<HostCtx> = { ...rest };
	if (operations)
		mcpOptions.operations =
			typeof operations === 'function' ? operations(info) : operations;
	const host: McpHost<HostCtx> = {
		execute: (args) => active.execute(args),
		schema: tags ? withTagNeeds(info.schema, tags) : info.schema,
		limits: active.graxia.limits,
		trustedDocuments: active.graxia.trustedDocuments,
	};
	return createMcp(host, mcpOptions);
}
