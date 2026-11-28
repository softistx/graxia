import {
	type Graxia,
	GraxiaConfigError,
	type GraxiaSocketData,
} from '@softistx/graxia';
import type { Generation } from '../../generation';
import type { Health } from '../../health';
import type { SupergraphInfo } from '../../plugins/types';
import type { Router } from '../../router-types';
import type { Active } from '../active';
import type { Source } from '../source';

/** What `router.reload()` tells. */
export interface ReloadResult {
	/** The id of the supergraph served once the reload is over: the SHA-256 of its SDL. */
	readonly id: string;
	/** Whether a new supergraph replaced the old one; `false` when the source holds the SDL already served. */
	readonly changed: boolean;
}

/** What a swap needs from the router it belongs to. */
export interface SwapParts<HostCtx extends object> {
	/** Builds the generation of an SDL, over the one it replaces; throws a `GraxiaConfigError` for an SDL it cannot serve. */
	build(sdl: string, previous: SupergraphInfo): Generation<HostCtx>;
	/** Where the SDL is read again; none for an SDL given as a string, or composed at start. */
	source: Source | undefined;
	/** How long a replaced generation keeps serving, in milliseconds. */
	drainMs: number;
	/** Plans the hottest documents on a generation before it serves; none without a plan cache. */
	warm?: ((generation: Generation<HostCtx>) => Promise<unknown>) | undefined;
	/** The longest a swap waits for `warm`, in milliseconds. */
	warmBudgetMs?: number | undefined;
	/** The probes `serve` answers, when the `health` option turned them on. */
	health?: Health | undefined;
	/** The GraphQL path (`path`), which a route of `serve` cannot take: `/graphql` when not set. */
	path?: string | false | undefined;
	/** Hears a reload that failed when no caller waits for it (a watcher, a poller, a drain). */
	report(error: unknown): void;
	/** What a member that needs a generation throws before there is one: the start's failure, or "not started yet" naming `member`. */
	notStarted(member: string): unknown;
}

/** The generations of a router: the one that serves, the ones that drain, and what makes a new one. */
export interface Swap<HostCtx extends object> {
	/** The generation that serves; `undefined` before the first one is adopted. */
	readonly active: Active<HostCtx> | undefined;
	/** Makes the first generation the one that serves. */
	adopt(generation: Generation<HostCtx>): Active<HostCtx>;
	/** Starts the watcher or the poller of the source, when it has one. */
	watch(): void;
	/** Builds, awaits and swaps in the generation of the source's SDL now. Rejects when it cannot; the old generation keeps serving. */
	reload(): Promise<ReloadResult>;
	/** The `websocket` handler that sends each socket to its generation. */
	readonly websocket: Bun.WebSocketHandler<GraxiaSocketData>;
	/** `upgrade` on the generation that serves, the socket tagged with it. */
	upgrade: Graxia<HostCtx>['upgrade'];
	/** The router's own `serve`: one `Bun.serve` whose fetch and sockets follow the swaps. */
	serve: Router<HostCtx>['serve'];
	/** Stops watching, gives up a reload, stops the servers, disposes of every generation. */
	close(options?: { timeout?: number }): Promise<void>;
}

/** What the functions of a swap share: data only, the behaviour is in the functions. */
export interface SwapState<HostCtx extends object> {
	readonly parts: SwapParts<HostCtx>;
	active: Active<HostCtx> | undefined;
	websocket: Bun.WebSocketHandler<GraxiaSocketData> | undefined;
	closed: boolean;
	/** Stops the watcher or the poller. */
	stop: (() => void) | undefined;
	/** The reload in progress, or the last: reloads run one at a time. */
	last: Promise<unknown>;
	/** The message of the last failure reported, until a reload succeeds. */
	reported: string | undefined;
	/** The timeout `dispose` was given, for the generations it disposes of. */
	closeTimeout: number | undefined;
	/** Aborts the reads of the source, at dispose. */
	readonly reads: AbortController;
	/** Ends the wait of each generation that drains: called at dispose. */
	readonly forces: Set<() => void>;
	/** The generations being disposed of. */
	readonly retiring: Set<Promise<void>>;
	readonly servers: Set<Bun.Server<GraxiaSocketData>>;
	/** Servers started before the first generation: each gets its sockets when it is adopted. */
	readonly waiting: Set<Bun.Server<GraxiaSocketData>>;
}

export const NO_SOURCE =
	'This router has no file or url to read again: router.reload() needs the supergraph option as { file } or { url }.';

export const DISPOSED_WHILE_RELOADING =
	'The router was disposed while it reloaded.';

/** A swap that serves nothing yet. */
export function createState<HostCtx extends object>(
	parts: SwapParts<HostCtx>,
): SwapState<HostCtx> {
	return {
		parts,
		active: undefined,
		websocket: undefined,
		closed: false,
		stop: undefined,
		last: Promise.resolve(),
		reported: undefined,
		closeTimeout: undefined,
		reads: new AbortController(),
		forces: new Set(),
		retiring: new Set(),
		servers: new Set(),
		waiting: new Set(),
	};
}

/** The generation that serves, or the reason there is none: `member` was used before the router started. */
export function servingOf<HostCtx extends object>(
	state: SwapState<HostCtx>,
	member: string,
): Active<HostCtx> {
	if (state.active) return state.active;
	throw state.parts.notStarted(member);
}

/** A refusal of the swap itself. */
export const disposedWhileReloading = () =>
	new GraxiaConfigError(DISPOSED_WHILE_RELOADING);
