import type {
	Mcp,
	McpOperationsOptions,
	McpOptions,
} from '@softistx/graxia-mcp';
import type { SupergraphInfo } from '../plugins/types';
import type { RouterMcpError } from './errors';
import type { TagPermission } from './tags';

/** The longest an MCP request is given to finish on the tools of a supergraph a swap replaced, unless `drainMs` says otherwise. */
export const DEFAULT_MCP_DRAIN_MS = 30_000;

/**
 * Options of {@link routerMcp}: those of `createMcp` (`name`, `can`, `auth`,
 * `operations`, `mutations`, `genericTools`, origins, `onError`…), plus how
 * the server follows the router's supergraph. `onError` also receives a
 * {@link RouterMcpError} when a new supergraph cannot be served as tools.
 */
export interface RouterMcpOptions<HostCtx extends object = Record<never, never>>
	extends Omit<McpOptions<HostCtx>, 'operations'> {
	/**
	 * Persisted operations as typed tools, as `createMcp`'s `operations`, or a
	 * function that gives them for a supergraph: it is called with each
	 * supergraph the tools are built for, so a new supergraph can bring its
	 * own manifest. A document the supergraph does not accept fails that
	 * build: the endpoint answers 503 and the failure is reported.
	 *
	 * @example
	 * operations: (supergraph) => ({ documents: manifestFor(supergraph.id) }),
	 */
	operations?:
		| McpOperationsOptions
		| ((supergraph: SupergraphInfo) => McpOperationsOptions);
	/**
	 * Reads each `@tag(name: "x")` of the supergraph on a type or a field as a
	 * permission `can` is asked for: `true` is `tag:x`, a function maps a tag
	 * to its permission (or `undefined` to leave that tag alone). A tagged
	 * field is then visible only to a caller `can` grants it. Absent: tags are
	 * not read (a `@needs` that survived composition still is).
	 *
	 * @example
	 * tags: (tag) => (tag === 'internal' ? 'staff' : undefined),
	 */
	tags?: TagPermission;
	/**
	 * How long the tools of a replaced supergraph keep finishing the requests
	 * that started on them, in milliseconds. Default 30 000, as the router's
	 * `reload.drainMs`.
	 */
	drainMs?: number;
}

/** What {@link RouterMcp.refresh} tells. */
export interface RouterMcpRefresh {
	/** The id of the supergraph whose tools serve once the refresh is over: absent when none could be built (the endpoint answers 503). */
	readonly id: string | undefined;
	/** Whether the tools were rebuilt for a new supergraph. */
	readonly changed: boolean;
	/** Why the new supergraph could not be served; the endpoint answers 503 until the next successful build. Already reported to `onError`. */
	readonly error?: RouterMcpError;
}

/** What {@link routerMcp} returns: an {@link Mcp} that follows the router's supergraph. */
export interface RouterMcp<HostCtx extends object = Record<never, never>>
	extends Mcp<HostCtx> {
	/** Resolves when the tools of the first supergraph are built; rejects with the {@link RouterMcpError} when they cannot be. */
	readonly ready: Promise<void>;
	/** The id of the supergraph the tools serve now: `undefined` before `ready`, or when none could be built. */
	readonly supergraphId: string | undefined;
	/**
	 * Rebuilds the tools now when the router serves another supergraph than
	 * the tools do, and, after a failure, tries that supergraph again. The
	 * server also does it on the first request after a swap; call this right
	 * after `router.reload()` to hear a failure at once.
	 */
	refresh(): Promise<RouterMcpRefresh>;
}
