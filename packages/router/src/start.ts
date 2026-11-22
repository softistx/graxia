import { GraxiaConfigError } from '@softistx/graxia';
import { composeAtStart } from './compose';
import { type AnyRouterOptions, createGeneration } from './generation';
import { createRouterPluginEngine } from './plugins/engine';
import { createPluginLifecycle } from './plugins/lifecycle';
import type { SupergraphInfo } from './plugins/types';
import { reporterOf } from './report';
import { propagation, resolvePropagate } from './security/propagate';
import { signerOf, signing } from './security/sign';
import { forwardOf } from './stitch';
import type { Active } from './supergraph/active';
import { drainOf, resolveSource } from './supergraph/source';
import { createSwap, type Swap } from './supergraph/swap';

/** The first generation of a router: built at once over a supergraph, or once its subgraphs are composed. */
export interface Start<HostCtx extends object> {
	/** The generations of the router: the one that serves now, and the swaps to the next. */
	readonly swap: Swap<HostCtx>;
	/** The generation that serves; `undefined` while the supergraph is being read or composed, and when that failed. */
	readonly active: Active<HostCtx> | undefined;
	/** Why the router could not start, once it is known. */
	failure: unknown;
	/** Resolves to the first generation; rejects with {@link Start.failure}. */
	readonly loaded: Promise<Active<HostCtx>>;
	/** What `router.ready` is. */
	readonly ready: Promise<void>;
	/** Runs the `onDispose` of the host's plugins, once: no instance of the router runs it. */
	disposePlugins(): Promise<void>;
	/**
	 * Gives up a start that is still composing, for `dispose`: the pending SDL
	 * reads are aborted, `loaded` and `ready` reject at once and nothing is
	 * reported. Does nothing once the start has settled.
	 */
	cancel(): void;
	/** Whether {@link Start.cancel} gave the start up. */
	readonly cancelled: boolean;
}

const DISPOSED =
	'The router was disposed before it composed its subgraphs: create it again.';

/** Tells `onUnexpected` why the router could not start or reload, as core tells it of a failed `setup`. */
function report(
	onUnexpected: AnyRouterOptions<object>['onUnexpected'],
	error: unknown,
	what = 'could not start',
): void {
	if (onUnexpected === false) return;
	const info = {
		requestId: undefined,
		correlationId: undefined,
		phase: 'setup',
	} as const;
	try {
		if (onUnexpected) onUnexpected(error, info);
		else if (process.env['NODE_ENV'] !== 'production')
			console.error(`[graxia] the router ${what}`, error);
	} catch {
		// A failing reporter must not turn into a second failure.
	}
}

/**
 * The router's `dispose`: once the instance has drained and disposed of the
 * router's own plugins, the host's plugins are disposed of, whatever the
 * instance's `dispose` threw; the first error is rethrown.
 */
export async function thenDisposePlugins(
	start: Start<object>,
	drained: Promise<void>,
): Promise<void> {
	let error: unknown;
	let failed = false;
	try {
		await drained;
	} catch (thrown) {
		error = thrown;
		failed = true;
	}
	try {
		await start.disposePlugins();
	} catch (thrown) {
		if (!failed) error = thrown;
		failed = true;
	}
	if (failed) throw error;
}

/**
 * Starts a router. Over a `supergraph` string the instance exists when this
 * returns. Over a file or a url, or over `subgraphs` alone, the options are
 * checked at once, then the supergraph is read or composed in the
 * background: `loaded` and `ready` resolve when it is served, and reject with
 * the reason when it cannot be, or with a `GraxiaConfigError` when the start
 * was cancelled first. A file or a url is then watched or polled: each change
 * builds the next generation (see {@link Swap}).
 */
export function startRouter<HostCtx extends object>(
	options: AnyRouterOptions<HostCtx>,
	exposeErrors: boolean,
): Start<HostCtx> {
	const sign = signerOf(options.keys, options.signing);
	const lists = resolvePropagate(options.propagate);
	const source = resolveSource(options.supergraph);
	const drainMs = drainOf(options.reload);
	const hostPlugins = options.plugins ?? [];
	// The built-ins around the host's hooks: what crosses the router first, the signature last.
	const phases = createRouterPluginEngine(hostPlugins, {
		first: [propagation(lists)],
		last: sign ? [signing(sign)] : [],
	});
	const lifecycle = createPluginLifecycle(hostPlugins);
	const disposePlugins = () => lifecycle.dispose();
	const onUnexpected = reporterOf(options.onUnexpected);
	const generate = (supergraph: string, previous?: SupergraphInfo) =>
		createGeneration(
			{
				...options,
				supergraph,
				...(onUnexpected === undefined ? {} : { onUnexpected }),
			},
			exposeErrors,
			{ phases, propagation: lists, plugins: lifecycle.next(), previous },
		);
	const swap = createSwap<HostCtx>({
		build: generate,
		source,
		drainMs,
		report: (error) =>
			report(options.onUnexpected, error, 'could not reload its supergraph'),
	});
	if (typeof options.supergraph === 'string') {
		const active = swap.adopt(generate(options.supergraph));
		return {
			swap,
			active,
			failure: undefined,
			loaded: Promise.resolve(active),
			ready: active.graxia.ready,
			disposePlugins,
			cancel() {},
			cancelled: false,
		};
	}
	// Checked here, not when the composed supergraph is stitched: a wrong value is thrown, not left to `ready`.
	forwardOf(options.forwardSubgraphErrors, exposeErrors);
	const reads = new AbortController();
	const first = source
		? source.read(reads.signal).then((read) => {
				if (!read)
					throw new GraxiaConfigError(`${source.label} answered nothing.`);
				return read;
			})
		: composeAtStart(options, sign, reads).then((sdl) => ({
				sdl,
				confirm() {},
			}));
	const start: Start<HostCtx> = {
		swap,
		get active() {
			return swap.active;
		},
		failure: undefined,
		loaded: first.then((read) => {
			const active = swap.adopt(generate(read.sdl));
			read.confirm();
			return active;
		}),
		get ready() {
			return ready;
		},
		disposePlugins,
		cancel() {
			if (swap.active || start.failure !== undefined) return;
			reads.abort(new GraxiaConfigError(DISPOSED));
		},
		get cancelled() {
			return reads.signal.aborted && start.failure === reads.signal.reason;
		},
	};
	const ready = start.loaded.then((active) => active.graxia.ready);
	// Watched once the first generation is served: a router that failed to start never swaps.
	ready.then(swap.watch, () => {});
	start.loaded.catch((error: unknown) => {
		start.failure = error;
		// A start its owner gave up did not fail: there is nothing to report.
		if (error !== reads.signal.reason) report(options.onUnexpected, error);
	});
	return start;
}
