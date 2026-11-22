import {
	createMcp,
	type Mcp,
	type McpHost,
	type McpOptions,
} from '@softistx/graxia-mcp';
import type { SupergraphInfo } from '../plugins/types';
import type { Router } from '../router-types';
import type { RouterMcpOptions } from './options';
import { withTagNeeds } from './tags';

/**
 * The MCP server of one supergraph: `createMcp` over a host whose schema is
 * the supergraph's public schema (with its tags read as permissions when
 * `tags` is set) and whose `execute` is the router's, so a call runs through
 * the plan, the subgraphs, the plugins and the context of an HTTP request.
 * Throws what `createMcp` throws: a persisted operation the schema does not
 * accept is a `GraxiaConfigError`.
 */
export function buildMcp<HostCtx extends object>(
	router: Router<HostCtx>,
	info: SupergraphInfo,
	options: RouterMcpOptions<HostCtx>,
): Mcp<HostCtx> {
	const { tags, drainMs: _drainMs, operations, ...rest } = options;
	const mcpOptions: McpOptions<HostCtx> = { ...rest };
	if (operations)
		mcpOptions.operations =
			typeof operations === 'function' ? operations(info) : operations;
	const host: McpHost<HostCtx> = {
		execute: (args) => router.execute(args),
		schema: tags ? withTagNeeds(info.schema, tags) : info.schema,
		limits: router.limits,
		trustedDocuments: router.trustedDocuments,
	};
	return createMcp(host, mcpOptions);
}
