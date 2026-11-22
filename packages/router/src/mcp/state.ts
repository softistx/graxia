import type { Mcp } from '@softistx/graxia-mcp';
import type { Router } from '../router-types';
import { activeOf, buildMcp } from './build';
import { RouterMcpError } from './errors';
import type { RouterMcpOptions, RouterMcpRefresh } from './options';

/** The tools of one supergraph. */
export interface Built<HostCtx extends object> {
	readonly id: string;
	readonly mcp: Mcp<HostCtx>;
}

/** What `routerMcp` keeps between calls: data only, changed by `sync`, `retire` and `stopAll`. */
export interface McpState<HostCtx extends object> {
	readonly router: Router<HostCtx>;
	readonly options: RouterMcpOptions<HostCtx>;
	readonly drainMs: number;
	readonly report: (error: unknown) => void;
	/** Tools of replaced (or failed-closed) supergraphs, finishing their requests until their timer fires. */
	readonly retiring: Map<Mcp<HostCtx>, Timer>;
	/** The tools that serve now. */
	current: Built<HostCtx> | undefined;
	/** The last supergraph tools were serving, for the code and the message of a failure. */
	servedId: string | undefined;
	/** The supergraph that could not be served: not tried again until `refresh()` or another supergraph. */
	failedId: string | undefined;
	/** Why there are no tools; answered as a 503. */
	error: RouterMcpError | undefined;
	disposed: boolean;
	/** The teardown under way or done: `dispose()` is idempotent. */
	stopping?: Promise<void>;
	/** Takes the teardown off the router's dispose chain. */
	unregister?: () => void;
}

/** Where a failure goes: `onError`, `console.error` by default, never throwing. */
export function reporterOf(
	option: RouterMcpOptions['onError'],
): (error: unknown) => void {
	if (option === false) return () => {};
	const sink =
		option ?? ((error: unknown) => console.error('[graxia/router-mcp]', error));
	return (error) => {
		try {
			sink(error);
		} catch {}
	};
}

/** Lets the tools finish their requests, then disposes of them after `drainMs`. */
export function retire<HostCtx extends object>(
	state: McpState<HostCtx>,
	mcp: Mcp<HostCtx>,
): void {
	const timer = setTimeout(() => {
		state.retiring.delete(mcp);
		mcp.dispose().catch(state.report);
	}, state.drainMs);
	timer.unref();
	state.retiring.set(mcp, timer);
}

/**
 * Builds the tools of the generation the router serves now, unless they
 * exist or failed already (`force` tries again). A build that fails stops
 * the previous tools (they retire and finish their calls) and leaves the
 * endpoint closed with the error: a stale tool list would not carry what the
 * new supergraph adds, a `@tag` for one.
 */
export function sync<HostCtx extends object>(
	state: McpState<HostCtx>,
	force = false,
): RouterMcpRefresh {
	const { current } = state;
	const active = activeOf(state.router);
	const same = { id: current?.id, changed: false };
	if (!active || state.disposed) return same;
	const { info } = active.generation;
	if (current?.id === info.id) return same;
	if (state.failedId === info.id && !force) return same;
	try {
		const built = { id: info.id, mcp: buildMcp(active, state.options) };
		if (current) retire(state, current.mcp);
		state.current = built;
		state.servedId = info.id;
		state.failedId = undefined;
		state.error = undefined;
		return { id: info.id, changed: true };
	} catch (cause) {
		const error = new RouterMcpError(
			state.servedId === undefined ? 'MCP_START_FAILED' : 'MCP_SWAP_FAILED',
			info.id,
			state.servedId,
			cause,
		);
		if (current) retire(state, current.mcp);
		state.current = undefined;
		state.failedId = info.id;
		state.error = error;
		state.report(error);
		return { id: undefined, changed: false, error };
	}
}

/** Disposes of every tool, the retiring ones included, and stops their timers. */
export function stopAll<HostCtx extends object>(
	state: McpState<HostCtx>,
): Promise<void> {
	state.stopping ??= stop(state);
	return state.stopping;
}

async function stop<HostCtx extends object>(
	state: McpState<HostCtx>,
): Promise<void> {
	state.disposed = true;
	state.unregister?.();
	const stopping = [state.current?.mcp, ...state.retiring.keys()];
	for (const timer of state.retiring.values()) clearTimeout(timer);
	state.retiring.clear();
	await Promise.all(stopping.map((mcp) => mcp?.dispose()));
}
