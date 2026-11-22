/** The error codes of `@softistx/graxia-router/mcp`: why the MCP server could not follow a supergraph. */
export const ROUTER_MCP_ERROR_CODES = [
	'MCP_SWAP_FAILED',
	'MCP_START_FAILED',
] as const;

/** A code only `@softistx/graxia-router/mcp` emits. */
export type RouterMcpErrorCode = (typeof ROUTER_MCP_ERROR_CODES)[number];

const FIXES: Record<RouterMcpErrorCode, string> = {
	MCP_SWAP_FAILED:
		'Fix the persisted operations (or the can and tags options) so they fit the new supergraph, then call mcp.refresh(). Until then the tools of the previous supergraph keep answering.',
	MCP_START_FAILED:
		'Fix the persisted operations (or the can and tags options) so they fit the supergraph, then call mcp.refresh(). Until then the endpoint answers 503.',
};

/**
 * Why the MCP server could not serve a supergraph as tools: a persisted
 * operation that no longer validates against it, a `tags` function that
 * throws, a schema `createMcp` cannot read. `MCP_SWAP_FAILED` says the
 * previous tools keep serving; `MCP_START_FAILED` says there are none yet.
 */
export class RouterMcpError extends Error {
	readonly code: RouterMcpErrorCode;
	/** The id of the supergraph that could not be served. */
	readonly supergraphId: string;
	/** The id of the supergraph whose tools keep serving; absent for `MCP_START_FAILED`. */
	readonly previousId: string | undefined;
	/** What to do. */
	readonly fix: string;

	constructor(
		code: RouterMcpErrorCode,
		supergraphId: string,
		previousId: string | undefined,
		cause: unknown,
	) {
		const reason = cause instanceof Error ? cause.message : String(cause);
		const id = supergraphId.slice(0, 8);
		super(
			code === 'MCP_SWAP_FAILED' && previousId !== undefined
				? `The MCP tools stay on supergraph ${previousId.slice(0, 8)}: supergraph ${id} cannot be served as tools. ${reason}`
				: `The MCP server cannot serve supergraph ${id}. ${reason}`,
			{ cause },
		);
		this.name = 'RouterMcpError';
		this.code = code;
		this.supergraphId = supergraphId;
		this.previousId = previousId;
		this.fix = FIXES[code];
	}
}
