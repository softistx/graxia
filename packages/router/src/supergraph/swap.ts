import {
	type Graxia,
	GraxiaConfigError,
	type GraxiaServeOptions,
	type GraxiaSocketData,
} from '@softistx/graxia';
import { type Generation, supergraphId } from '../generation';
import type { SupergraphInfo } from '../plugins/types';
import { type Active, activate } from './active';
import { stableWebsocket, upgradedBy } from './dispatch';
import { within } from './drain';
import { poll } from './poll';
import type { Source } from './source';
import { watchFile } from './watch';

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
	/** Hears a reload that failed when no caller waits for it (a watcher, a poller, a drain). */
	report(error: unknown): void;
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
	serve: Graxia<HostCtx>['serve'];
	/** Stops watching, gives up a reload, stops the servers, disposes of every generation. */
	close(options?: { timeout?: number }): Promise<void>;
}

const NO_SOURCE =
	'This router has no file or url to read again: router.reload() needs the supergraph option as { file } or { url }.';

/** Creates the swap of one router. */
export function createSwap<HostCtx extends object>(
	parts: SwapParts<HostCtx>,
): Swap<HostCtx> {
	const { source, drainMs } = parts;
	let active: Active<HostCtx> | undefined;
	let websocket: Bun.WebSocketHandler<GraxiaSocketData> | undefined;
	let closed = false;
	let stop: (() => void) | undefined;
	let last: Promise<unknown> = Promise.resolve();
	let reported: string | undefined;
	let closeTimeout: number | undefined;
	const reads = new AbortController();
	const forced = Promise.withResolvers<void>();
	const retiring = new Set<Promise<void>>();
	const servers = new Set<Bun.Server<GraxiaSocketData>>();

	/** The replaced generation serves what started on it, then is disposed of. */
	const retire = (old: Active<HostCtx>) => {
		const done = (async () => {
			await within(
				Promise.race([old.drain.whenIdle(), forced.promise]),
				drainMs,
			);
			await old.graxia.dispose({ timeout: closeTimeout ?? drainMs });
		})().catch(parts.report);
		retiring.add(done);
		void done.then(() => retiring.delete(done));
	};

	const run = async (): Promise<ReloadResult> => {
		if (!source || !active) throw new GraxiaConfigError(NO_SOURCE);
		const read = await source.read(reads.signal);
		const serving = active.generation;
		if (!read) return { id: serving.id, changed: false };
		const id = supergraphId(read.sdl);
		if (id === serving.id) {
			read.confirm();
			return { id, changed: false };
		}
		const next = parts.build(read.sdl, serving.info);
		try {
			await next.graxia.ready;
		} catch (error) {
			void next.graxia.dispose({ timeout: 0 }).catch(() => {});
			throw error;
		}
		if (closed) {
			void next.graxia.dispose({ timeout: 0 }).catch(() => {});
			throw new GraxiaConfigError('The router was disposed while it reloaded.');
		}
		const old = active;
		// One synchronous step: a request meets the old generation or the new one, never none.
		active = activate(next);
		read.confirm();
		retire(old);
		return { id, changed: true };
	};

	/** One reload at a time, in the order asked. */
	const reload = (): Promise<ReloadResult> => {
		const result = last.then(run, run);
		last = result.catch(() => {});
		return result;
	};

	/** A reload nobody waits for: a failure is reported once, until it changes or a reload succeeds. */
	const reloadQuietly = async () => {
		try {
			await reload();
			reported = undefined;
		} catch (error) {
			if (closed) return;
			const key = error instanceof Error ? error.message : String(error);
			if (key === reported) return;
			reported = key;
			parts.report(error);
		}
	};

	const swap: Swap<HostCtx> = {
		get active() {
			return active;
		},
		adopt(generation) {
			active = activate(generation);
			return active;
		},
		watch() {
			const { schedule } = source ?? {};
			if (!schedule || stop || closed) return;
			stop =
				schedule.kind === 'watch'
					? watchFile(
							schedule.path,
							schedule.debounceMs,
							() => void reloadQuietly(),
							parts.report,
						)
					: poll(schedule.everyMs, reloadQuietly);
		},
		reload,
		get websocket() {
			if (!active)
				throw new GraxiaConfigError(
					'The router has not started yet: await router.ready before using router.websocket.',
				);
			websocket ??= stableWebsocket(
				active.graxia.websocket as never,
				() => active as never,
			);
			return websocket;
		},
		upgrade: (request, server, ...[serverContext]) => {
			const current = active;
			if (!current)
				throw new GraxiaConfigError(
					'The router has not started yet: await router.ready before using router.upgrade.',
				);
			return current.graxia.upgrade(
				request,
				server,
				upgradedBy(serverContext, current as never) as never,
			);
		},
		serve: (...[serveOptions]) => {
			const { serverContext, ...bunOptions } = (serveOptions ??
				{}) as GraxiaServeOptions & { serverContext?: Record<string, unknown> };
			const handler = swap.websocket;
			const server = Bun.serve<GraxiaSocketData>({
				...(bunOptions as GraxiaServeOptions),
				websocket: handler,
				fetch: (request, bun) => {
					const current = active;
					if (!current) return new Response(null, { status: 503 });
					const context = { ...serverContext, server: bun };
					return current.graxia.isUpgrade(request)
						? swap.upgrade(request, bun, context as never)
						: current.fetch(request, context as never);
				},
			});
			servers.add(server);
			return server;
		},
		async close(options) {
			closed = true;
			closeTimeout = options?.timeout;
			stop?.();
			reads.abort(
				new GraxiaConfigError('The router was disposed while it reloaded.'),
			);
			forced.resolve();
			await last;
			await Promise.all([...servers].map((server) => server.stop()));
			await active?.graxia.dispose(options);
			await Promise.all(retiring);
		},
	};
	return swap;
}
