import { GraxiaConfigError, type GraxiaPlugin } from '@softistx/graxia';
import { composeAtStart } from './compose';
import { type AnyRouterOptions, createGeneration } from './generation';
import { resolveHealth } from './health';
import { calls } from './plan/calls';
import { createPlanRuntime, type PlanRuntime } from './plan/planner';
import { swapWarm, warmOnStart } from './plan/wire';
import { createRouterPluginEngine } from './plugins/engine';
import { createPluginLifecycle } from './plugins/lifecycle';
import type { SupergraphInfo } from './plugins/types';
import { reporterOf } from './report';
import { propagation, resolvePropagate } from './security/propagate';
import { signerOf, signing } from './security/sign';
import { forwardOf } from './stitch';
import type { Active } from './supergraph/active';
import {
	drainOf,
	type Fetched,
	resolveSource,
	type Source,
} from './supergraph/source';
import { createSwap, type Swap, type SwapParts } from './supergraph/swap';

/** The first generation of a router: built at once over a supergraph, or once its subgraphs are composed. */
export interface Start<HostCtx extends object> {
	/** The generations of the router: the one that serves now, and the swaps to the next. */
	readonly swap: Swap<HostCtx>;
	/** The generation that serves; `undefined` while the supergraph is being read or composed, and when that failed. */
	readonly active: Active<HostCtx> | undefined;
	/** Why the router could not start, once it is known. */
	readonly failure: unknown;
	/** Resolves to the first generation; rejects with {@link Start.failure}. */
	readonly loaded: Promise<Active<HostCtx>>;
	/** The plan cache and what works on it. */
	readonly plan: PlanRuntime;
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
export function report(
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

/** What a member that needs the supergraph throws before it is served: why the start failed, or that it has not started. */
export function notStartedError(failure: unknown, member: string): unknown {
	return (
		failure ??
		new GraxiaConfigError(
			`The router has not started yet: await router.ready before using router.${member}.`,
		)
	);
}

/** A router whose supergraph is its first generation already: nothing to wait for or to give up. */
function served<HostCtx extends object>(
	swap: Swap<HostCtx>,
	plan: PlanRuntime,
	active: Active<HostCtx>,
	disposePlugins: () => Promise<void>,
): Start<HostCtx> {
	return {
		swap,
		plan,
		active,
		failure: undefined,
		loaded: Promise.resolve(active),
		ready: active.graxia.ready,
		disposePlugins,
		cancel() {},
		cancelled: false,
	};
}

/** The first read of the supergraph: its source, or the composition of the subgraphs. */
function firstRead<HostCtx extends object>(
	options: AnyRouterOptions<HostCtx>,
	source: Source | undefined,
	sign: ReturnType<typeof signerOf>,
	reads: AbortController,
): Promise<Fetched> {
	if (!source)
		return composeAtStart(options, sign, reads).then((sdl) => ({
			sdl,
			confirm() {},
		}));
	return source.read(reads.signal).then((read) => {
		if (!read) throw new GraxiaConfigError(`${source.label} answered nothing.`);
		return read;
	});
}

/** The router's phases: its built-ins around the host's hooks, what crosses the router first and the signature last. */
function phasesOf(
	hostPlugins: readonly GraxiaPlugin<any, any>[],
	plan: PlanRuntime,
	lists: ReturnType<typeof resolvePropagate>,
	sign: ReturnType<typeof signerOf>,
) {
	return createRouterPluginEngine(hostPlugins, {
		first: [propagation(lists), calls(plan.telemetry)],
		last: sign ? [signing(sign)] : [],
	});
}

/** What the swap of a router needs from it: how to build a generation, where its SDL is read again, the probes, the GraphQL path and the reports. */
function swapPartsOf<HostCtx extends object>(
	options: AnyRouterOptions<HostCtx>,
	source: ReturnType<typeof resolveSource>,
	plan: PlanRuntime,
	build: SwapParts<HostCtx>['build'],
	failure: () => unknown,
): SwapParts<HostCtx> {
	return {
		build,
		source,
		drainMs: drainOf(options.reload),
		health: resolveHealth(options.health),
		path: options.path,
		...swapWarm(plan),
		report: (error) =>
			report(options.onUnexpected, error, 'could not reload its supergraph'),
		notStarted: (member) => notStartedError(failure(), member),
	};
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
	const hostPlugins = options.plugins ?? [];
	const plan = createPlanRuntime(options.planCache, options.telemetry);
	const phases = phasesOf(hostPlugins, plan, lists, sign);
	const lifecycle = createPluginLifecycle(hostPlugins);
	const onUnexpected = reporterOf(options.onUnexpected);
	const generate = (supergraph: string, previous?: SupergraphInfo) =>
		createGeneration(
			{
				...options,
				supergraph,
				...(onUnexpected === undefined ? {} : { onUnexpected }),
			},
			exposeErrors,
			{ phases, propagation: lists, plugins: lifecycle.next(), previous, plan },
		);
	let failure: unknown;
	const swap = createSwap<HostCtx>(
		swapPartsOf(options, source, plan, generate, () => failure),
	);
	if (typeof options.supergraph === 'string')
		return served(
			swap,
			plan,
			warmOnStart(plan, swap.adopt(generate(options.supergraph))),
			() => lifecycle.dispose(),
		);
	// Checked here, not when the composed supergraph is stitched: a wrong value is thrown, not left to `ready`.
	forwardOf(options.forwardSubgraphErrors, exposeErrors);
	const reads = new AbortController();
	const first = firstRead(options, source, sign, reads);
	const start: Start<HostCtx> = {
		swap,
		plan,
		get active() {
			return swap.active;
		},
		get failure() {
			return failure;
		},
		loaded: first.then((read) => {
			const active = warmOnStart(plan, swap.adopt(generate(read.sdl)));
			read.confirm();
			return active;
		}),
		get ready() {
			return ready;
		},
		disposePlugins: () => lifecycle.dispose(),
		cancel() {
			if (swap.active || failure !== undefined) return;
			reads.abort(new GraxiaConfigError(DISPOSED));
		},
		get cancelled() {
			return reads.signal.aborted && failure === reads.signal.reason;
		},
	};
	const ready = start.loaded.then((active) => active.graxia.ready);
	// Watched once the first generation is served: a router that failed to start never swaps.
	ready.then(swap.watch, () => {});
	start.loaded.catch((error: unknown) => {
		failure = error;
		// A start its owner gave up did not fail: there is nothing to report.
		if (error !== reads.signal.reason) report(options.onUnexpected, error);
	});
	return start;
}
